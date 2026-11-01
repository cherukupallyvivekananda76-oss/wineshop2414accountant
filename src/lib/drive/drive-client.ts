// ==========================================
// Google Drive API v3 Client & Hierarchy Provisioner
// Wine Shop Retail Ledger System
// ==========================================

import { sanitizeFilename } from "../../services/invoice-service.ts";

export class DriveApiError extends Error {
  statusCode: number;
  code: string;
  responseBody?: any;

  constructor(
    message: string,
    statusCode = 500,
    code = "DRIVE_API_ERROR",
    responseBody?: any
  ) {
    super(message);
    this.name = "DriveApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.responseBody = responseBody;
  }
}

export class DriveAuthError extends DriveApiError {
  constructor(message: string, statusCode = 401, responseBody?: any) {
    super(message, statusCode, "DRIVE_AUTH_ERROR", responseBody);
    this.name = "DriveAuthError";
  }
}

export class DriveRateLimitError extends DriveApiError {
  constructor(message: string, statusCode = 429, responseBody?: any) {
    super(message, statusCode, "DRIVE_RATE_LIMIT", responseBody);
    this.name = "DriveRateLimitError";
  }
}

export class DriveServerError extends DriveApiError {
  constructor(message: string, statusCode = 500, responseBody?: any) {
    super(message, statusCode, "DRIVE_SERVER_ERROR", responseBody);
    this.name = "DriveServerError";
  }
}

export interface DriveClientOptions {
  fetchFn?: typeof fetch;
  tokenEndpoint?: string;
  driveApiUrl?: string;
  uploadApiUrl?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface HierarchyFolders {
  rootFolderId: string;
  genFolderId: string;
  invFolderId: string;
}

/**
 * Creates standard multipart/related body for Google Drive v3 file creation.
 */
export function createMultipartBody(
  metadata: Record<string, any>,
  contentType: string,
  contentBuffer: Buffer | Uint8Array
): { boundary: string; bodyBuffer: Buffer } {
  const boundary = `-------WineShopSync${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}\r\n`;
  const contentHeader = `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`;
  const footer = `\r\n--${boundary}--\r\n`;

  const buf = Buffer.isBuffer(contentBuffer)
    ? contentBuffer
    : Buffer.from(contentBuffer);
  const bodyBuffer = Buffer.concat([
    Buffer.from(metaPart, "utf-8"),
    Buffer.from(contentHeader, "utf-8"),
    buf,
    Buffer.from(footer, "utf-8"),
  ]);

  return { boundary, bodyBuffer };
}

/**
 * Clean Drive API v3 client abstraction supporting:
 * - Dynamic folder provisioning (WineShopStock/Generated/[YYYY]/[MM] & WineShopStock/Invoices/[YYYY]/[MM])
 * - Folder ID caching on Shop
 * - Automatic HTTP 401 token refresh against Google token endpoint with persistence to Account or User table
 * - Error classification (401 Auth, 429 RateLimit, 5xx Server Error)
 */
export class GoogleDriveClient {
  public fetchFn: typeof fetch;
  public tokenEndpoint: string;
  public driveApiUrl: string;
  public uploadApiUrl: string;
  public clientId: string;
  public clientSecret: string;

  constructor(options: DriveClientOptions = {}) {
    this.fetchFn = options.fetchFn || globalThis.fetch.bind(globalThis);
    this.tokenEndpoint =
      options.tokenEndpoint ||
      process.env.GOOGLE_TOKEN_ENDPOINT ||
      "https://oauth2.googleapis.com/token";
    this.driveApiUrl =
      options.driveApiUrl ||
      process.env.GOOGLE_DRIVE_API_URL ||
      "https://www.googleapis.com/drive/v3";
    this.uploadApiUrl =
      options.uploadApiUrl ||
      process.env.GOOGLE_DRIVE_UPLOAD_URL ||
      "https://www.googleapis.com/upload/drive/v3";
    this.clientId = options.clientId || process.env.GOOGLE_CLIENT_ID || "";
    this.clientSecret =
      options.clientSecret || process.env.GOOGLE_CLIENT_SECRET || "";
  }

  /**
   * Looks up the Google OAuth credentials linked to the shop's ownerGoogleId or userId.
   * Supports both mock `db.account` (for unit tests) and Supabase `db.user` columns.
   */
  async getAccountForShop(shop: any, db: any) {
    if (!shop) {
      throw new DriveAuthError(
        "Shop entity required to locate Google credentials.",
        401
      );
    }

    const conditions: Array<Record<string, any>> = [];
    if (shop.ownerGoogleId) {
      conditions.push({ providerAccountId: shop.ownerGoogleId });
    }
    if (shop.userId) {
      conditions.push({ userId: shop.userId });
    }

    if (conditions.length === 0) {
      throw new DriveAuthError(
        `Shop ${shop.id} lacks ownerGoogleId or userId. Cannot resolve Google Account.`,
        401
      );
    }

    if (db?.account && typeof db.account.findFirst === "function") {
      const account = await db.account.findFirst({
        where: {
          provider: "google",
          OR: conditions,
        },
      });

      if (!account) {
        throw new DriveAuthError(
          `No NextAuth Google Account record found for shop owner (${shop.ownerGoogleId || shop.id}). Re-authentication required.`,
          401
        );
      }

      return account;
    }

    // Fallback to User table when Account model is removed (Supabase migration)
    if (db?.user && typeof db.user.findFirst === "function") {
      const userConditions: Array<Record<string, any>> = [];
      if (shop.userId) userConditions.push({ id: shop.userId });
      if (shop.ownerGoogleId) userConditions.push({ googleSub: shop.ownerGoogleId });

      const user = await db.user.findFirst({
        where: { OR: userConditions },
      });

      if (user && (user.googleAccessToken || user.googleRefreshToken)) {
        return {
          id: user.id,
          userId: user.id,
          access_token: user.googleAccessToken,
          refresh_token: user.googleRefreshToken,
          expires_at: user.googleTokenExpiresAt,
          _isUserRecord: true,
        };
      }
    }

    throw new DriveAuthError(
      `No Google Account credentials found for shop owner (${shop.ownerGoogleId || shop.id}). Re-authentication required.`,
      401
    );
  }

  /**
   * Refreshes the OAuth access_token using the stored refresh_token,
   * updates the Account or User table, and returns the fresh access token.
   */
  async refreshAccessToken(shop: any, db: any): Promise<string> {
    const account = await this.getAccountForShop(shop, db);

    if (!account.refresh_token) {
      throw new DriveAuthError(
        `No refresh_token found for shop owner (${shop.ownerGoogleId || shop.id}). Offline access re-consent required.`,
        401
      );
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: account.refresh_token,
      grant_type: "refresh_token",
    });

    const res = await this.fetchFn(this.tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      throw new DriveAuthError(
        `Google token refresh failed (HTTP ${res.status}): ${errorText}`,
        res.status,
        errorText
      );
    }

    const data = await res.json();
    if (!data?.access_token) {
      throw new DriveAuthError(
        "Google token endpoint response omitted access_token.",
        401,
        data
      );
    }

    const newAccessToken = data.access_token as string;
    const expiresIn =
      typeof data.expires_in === "number" ? data.expires_in : 3600;
    const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;

    // Persist fresh tokens back to Account or User
    if (account._isUserRecord && db?.user?.update) {
      await db.user.update({
        where: { id: account.id },
        data: {
          googleAccessToken: newAccessToken,
          googleTokenExpiresAt: expiresAt,
          ...(data.refresh_token ? { googleRefreshToken: data.refresh_token } : {}),
        },
      });
    } else if (db?.account?.update) {
      await db.account.update({
        where: { id: account.id },
        data: {
          access_token: newAccessToken,
          expires_at: expiresAt,
          ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
        },
      });
    }

    account.access_token = newAccessToken;
    account.expires_at = expiresAt;

    return newAccessToken;
  }

  /**
   * Retrieves an access token, proactively refreshing if expired or expiring within 60s.
   */
  async getValidAccessToken(shop: any, db: any): Promise<string> {
    const account = await this.getAccountForShop(shop, db);

    const nowSeconds = Math.floor(Date.now() / 1000);
    const isExpired =
      typeof account.expires_at === "number" &&
      account.expires_at <= nowSeconds + 60;

    if ((!account.access_token || isExpired) && account.refresh_token) {
      return await this.refreshAccessToken(shop, db);
    }

    if (isExpired && !account.refresh_token) {
      throw new DriveAuthError(
        `Access token for shop owner (${shop.ownerGoogleId || shop.id}) is expired and no refresh_token is available. Re-authentication required.`,
        401
      );
    }

    if (!account.access_token) {
      throw new DriveAuthError(
        `Google Account for shop ${shop.id} has no valid access_token or refresh_token.`,
        401
      );
    }

    return account.access_token;
  }

  /**
   * Executes a Drive API call with automatic 401 retry recovery,
   * rate-limit error classification, and 5xx server error detection.
   */
  async executeWithAuth<T>(
    shop: any,
    db: any,
    requestFn: (accessToken: string) => Promise<Response>
  ): Promise<T> {
    let token = await this.getValidAccessToken(shop, db);
    let res = await requestFn(token);

    // 1. Automatic 401 Token Refresh Recovery
    if (res.status === 401) {
      try {
        token = await this.refreshAccessToken(shop, db);
        res = await requestFn(token);
      } catch (refreshErr) {
        if (refreshErr instanceof DriveAuthError) throw refreshErr;
        throw new DriveAuthError(
          `Token refresh failed after 401 response: ${(refreshErr as any)?.message}`,
          401
        );
      }
    }

    // 2. HTTP 429 Rate Limit
    if (res.status === 429) {
      const text = await res.text().catch(() => "");
      throw new DriveRateLimitError(
        `Google Drive API rate limit exceeded (HTTP 429): ${text}`,
        429,
        text
      );
    }

    // 3. HTTP 5xx Server Errors
    if (res.status >= 500) {
      const text = await res.text().catch(() => "");
      throw new DriveServerError(
        `Google Drive API server error (HTTP ${res.status}): ${text}`,
        res.status,
        text
      );
    }

    // 4. Other non-2xx failures
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 401) {
        throw new DriveAuthError(
          `Google Drive API unauthorized (HTTP 401): ${text}`,
          401,
          text
        );
      }
      throw new DriveApiError(
        `Google Drive API request failed (HTTP ${res.status}): ${text}`,
        res.status,
        "DRIVE_REQUEST_FAILED",
        text
      );
    }

    const contentType = res.headers?.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as T;
    }
    return (await res.text()) as any;
  }

  /**
   * Clears cached folder IDs on Shop to force fresh re-provisioning.
   */
  async invalidateFolderCache(shop: any, db: any): Promise<void> {
    if (db?.shop?.update && shop?.id) {
      try {
        await db.shop.update({
          where: { id: shop.id },
          data: {
            gdriveRootFolderId: null,
            gdriveGenFolderId: null,
            gdriveInvFolderId: null,
          },
        });
      } catch {}
    }
    if (shop) {
      shop.gdriveRootFolderId = null;
      shop.gdriveGenFolderId = null;
      shop.gdriveInvFolderId = null;
    }
  }

  /**
   * Finds an existing non-trashed folder by name and parent folder ID.
   */
  async findFolder(
    name: string,
    parentId: string,
    shop: any,
    db: any
  ): Promise<string | null> {
    const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const parentQuery =
      parentId === "root"
        ? "'root' in parents"
        : `'${parentId}' in parents`;
    const q = `name = '${escaped}' and ${parentQuery} and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const url = `${this.driveApiUrl}/files?q=${encodeURIComponent(
      q
    )}&fields=files(id, name, mimeType)&pageSize=1`;

    const data = await this.executeWithAuth<{ files?: Array<{ id: string }> }>(
      shop,
      db,
      (token) =>
        this.fetchFn(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        })
    );

    return data?.files && data.files.length > 0 ? data.files[0].id : null;
  }

  /**
   * Creates a folder in Google Drive under a parent folder.
   */
  async createFolder(
    name: string,
    parentId: string,
    shop: any,
    db: any
  ): Promise<string> {
    const url = `${this.driveApiUrl}/files?fields=id,name`;
    const body: Record<string, any> = {
      name,
      mimeType: "application/vnd.google-apps.folder",
    };
    if (parentId) {
      body.parents = [parentId];
    }

    const data = await this.executeWithAuth<{ id: string }>(shop, db, (token) =>
      this.fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      })
    );

    return data.id;
  }

  /**
   * Finds or creates a folder under a parent.
   */
  async getOrCreateFolder(
    name: string,
    parentId: string,
    shop: any,
    db: any
  ): Promise<string> {
    const existingId = await this.findFolder(name, parentId, shop, db);
    if (existingId) {
      return existingId;
    }
    return await this.createFolder(name, parentId, shop, db);
  }

  /**
   * Provisions personal Google Drive directory structure:
   * WineShopStock/
   * ├── Generated/
   * └── Invoices/
   *
   * Caches folder IDs on Shop (gdriveRootFolderId, gdriveGenFolderId, gdriveInvFolderId)
   * to avoid redundant lookup queries.
   */
  async provisionHierarchy(
    shop: any,
    db: any,
    forceRefresh = false
  ): Promise<HierarchyFolders> {
    if (forceRefresh) {
      await this.invalidateFolderCache(shop, db);
    }

    // 1. Check if all 3 folder IDs are already cached on Shop
    if (
      shop.gdriveRootFolderId &&
      shop.gdriveGenFolderId &&
      shop.gdriveInvFolderId
    ) {
      return {
        rootFolderId: shop.gdriveRootFolderId,
        genFolderId: shop.gdriveGenFolderId,
        invFolderId: shop.gdriveInvFolderId,
      };
    }

    // 2. Resolve or create root folder "WineShopStock"
    const rootFolderId =
      shop.gdriveRootFolderId ||
      (await this.getOrCreateFolder("WineShopStock", "root", shop, db));

    // 3. Resolve or create "Generated" subfolder
    const genFolderId =
      shop.gdriveGenFolderId ||
      (await this.getOrCreateFolder("Generated", rootFolderId, shop, db));

    // 4. Resolve or create "Invoices" subfolder
    const invFolderId =
      shop.gdriveInvFolderId ||
      (await this.getOrCreateFolder("Invoices", rootFolderId, shop, db));

    // 5. Update Shop in database if any folder ID was newly created
    if (
      shop.gdriveRootFolderId !== rootFolderId ||
      shop.gdriveGenFolderId !== genFolderId ||
      shop.gdriveInvFolderId !== invFolderId
    ) {
      await db.shop.update({
        where: { id: shop.id },
        data: {
          gdriveRootFolderId: rootFolderId,
          gdriveGenFolderId: genFolderId,
          gdriveInvFolderId: invFolderId,
        },
      });

      shop.gdriveRootFolderId = rootFolderId;
      shop.gdriveGenFolderId = genFolderId;
      shop.gdriveInvFolderId = invFolderId;
    }

    return {
      rootFolderId,
      genFolderId,
      invFolderId,
    };
  }

  /**
   * Ensures the [YYYY]/[MM] subfolders exist within a parent category folder.
   */
  async ensureDateFolders(
    parentFolderId: string,
    sheetDate: string,
    shop: any,
    db: any
  ): Promise<{ yearFolderId: string; monthFolderId: string }> {
    const parts = sheetDate.split("-");
    const year = parts[0] || "2026";
    const month = (parts[1] || "01").padStart(2, "0");

    const yearFolderId = await this.getOrCreateFolder(
      year,
      parentFolderId,
      shop,
      db
    );
    const monthFolderId = await this.getOrCreateFolder(
      month,
      yearFolderId,
      shop,
      db
    );

    return { yearFolderId, monthFolderId };
  }

  /**
   * Finds a non-trashed file by name in a parent folder.
   */
  async findFileByName(
    name: string,
    parentFolderId: string,
    shop: any,
    db: any
  ): Promise<string | null> {
    const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const parentQuery =
      parentFolderId === "root"
        ? "'root' in parents"
        : `'${parentFolderId}' in parents`;
    const q = `name = '${escaped}' and ${parentQuery} and trashed = false`;
    const url = `${this.driveApiUrl}/files?q=${encodeURIComponent(
      q
    )}&fields=files(id, name, mimeType)&pageSize=1`;

    const data = await this.executeWithAuth<{ files?: Array<{ id: string }> }>(
      shop,
      db,
      (token) =>
        this.fetchFn(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        })
    );

    return data?.files && data.files.length > 0 ? data.files[0].id : null;
  }

  /**
   * Uploads or updates a DailySheet JSON payload under:
   * WineShopStock/Generated/[YYYY]/[MM]/[YYYY-MM-DD]_Sheet.json
   */
  async uploadSheetJson(options: {
    shop: any;
    db: any;
    genFolderId: string;
    sheetDate: string;
    jsonData: any;
    existingFileId?: string | null;
  }): Promise<{ fileId: string }> {
    const { shop, db, genFolderId, sheetDate, jsonData, existingFileId } =
      options;

    let monthFolderId: string;
    try {
      const dateFolders = await this.ensureDateFolders(
        genFolderId,
        sheetDate,
        shop,
        db
      );
      monthFolderId = dateFolders.monthFolderId;
    } catch (err: any) {
      if (err?.statusCode === 404) {
        // Parent folder was deleted remotely -> self-heal by re-provisioning
        const freshHierarchy = await this.provisionHierarchy(shop, db, true);
        const dateFolders = await this.ensureDateFolders(
          freshHierarchy.genFolderId,
          sheetDate,
          shop,
          db
        );
        monthFolderId = dateFolders.monthFolderId;
      } else {
        throw err;
      }
    }

    const filename = `${sheetDate}_Sheet.json`;
    const contentStr =
      typeof jsonData === "string"
        ? jsonData
        : JSON.stringify(jsonData, null, 2);

    let targetFileId = existingFileId || null;
    if (!targetFileId) {
      targetFileId = await this.findFileByName(
        filename,
        monthFolderId,
        shop,
        db
      );
    }

    // If file already exists, update/overwrite its content via media upload
    if (targetFileId) {
      try {
        const updateUrl = `${this.uploadApiUrl}/files/${targetFileId}?uploadType=media`;
        const updated = await this.executeWithAuth<{ id: string }>(
          shop,
          db,
          (token) =>
            this.fetchFn(updateUrl, {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json; charset=UTF-8",
              },
              body: contentStr,
            })
        );
        return { fileId: updated?.id || targetFileId };
      } catch (err: any) {
        // If file was deleted remotely (404), fall through to recreate
        if (err?.statusCode !== 404) {
          throw err;
        }
      }
    }

    // Create new file via multipart upload
    const { boundary, bodyBuffer } = createMultipartBody(
      {
        name: filename,
        parents: [monthFolderId],
        mimeType: "application/json",
      },
      "application/json",
      Buffer.from(contentStr, "utf-8")
    );

    const uploadUrl = `${this.uploadApiUrl}/files?uploadType=multipart&fields=id,name`;
    const created = await this.executeWithAuth<{ id: string }>(
      shop,
      db,
      (token) =>
        this.fetchFn(uploadUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": `multipart/related; boundary=${boundary}`,
          },
          body: bodyBuffer as any,
        })
    );

    return { fileId: created.id };
  }

  /**
   * Streams/uploads an invoice challan PDF to:
   * WineShopStock/Invoices/[YYYY]/[MM]/[YYYY-MM-DD]_[FileName].pdf
   */
  async uploadInvoicePdf(options: {
    shop: any;
    db: any;
    invFolderId: string;
    sheetDate: string;
    filename: string;
    buffer: Buffer | Uint8Array;
    existingFileId?: string | null;
  }): Promise<{ fileId: string }> {
    const {
      shop,
      db,
      invFolderId,
      sheetDate,
      filename,
      buffer,
      existingFileId,
    } = options;

    let monthFolderId: string;
    try {
      const dateFolders = await this.ensureDateFolders(
        invFolderId,
        sheetDate,
        shop,
        db
      );
      monthFolderId = dateFolders.monthFolderId;
    } catch (err: any) {
      if (err?.statusCode === 404) {
        const freshHierarchy = await this.provisionHierarchy(shop, db, true);
        const dateFolders = await this.ensureDateFolders(
          freshHierarchy.invFolderId,
          sheetDate,
          shop,
          db
        );
        monthFolderId = dateFolders.monthFolderId;
      } else {
        throw err;
      }
    }

    const cleanName = sanitizeFilename(filename);
    const pdfFilename = cleanName.toLowerCase().endsWith(".pdf")
      ? cleanName
      : `${cleanName}.pdf`;
    const targetName = pdfFilename.startsWith(sheetDate)
      ? pdfFilename
      : `${sheetDate}_${pdfFilename}`;

    let targetFileId = existingFileId || null;
    if (!targetFileId) {
      targetFileId = await this.findFileByName(
        targetName,
        monthFolderId,
        shop,
        db
      );
    }

    // Overwrite existing file content if it already exists
    if (targetFileId) {
      try {
        const updateUrl = `${this.uploadApiUrl}/files/${targetFileId}?uploadType=media`;
        const updated = await this.executeWithAuth<{ id: string }>(
          shop,
          db,
          (token) =>
            this.fetchFn(updateUrl, {
              method: "PATCH",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/pdf",
              },
              body: buffer as any,
            })
        );
        return { fileId: updated?.id || targetFileId };
      } catch (err: any) {
        if (err?.statusCode !== 404) {
          throw err;
        }
      }
    }

    // Create new PDF file via multipart upload
    const { boundary, bodyBuffer } = createMultipartBody(
      {
        name: targetName,
        parents: [monthFolderId],
        mimeType: "application/pdf",
      },
      "application/pdf",
      buffer
    );

    const uploadUrl = `${this.uploadApiUrl}/files?uploadType=multipart&fields=id,name`;
    const created = await this.executeWithAuth<{ id: string }>(
      shop,
      db,
      (token) =>
        this.fetchFn(uploadUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": `multipart/related; boundary=${boundary}`,
          },
          body: bodyBuffer as any,
        })
    );

    return { fileId: created.id };
  }
}

export const driveClient = new GoogleDriveClient();
