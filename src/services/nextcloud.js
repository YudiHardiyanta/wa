function configuredUrl(value) {
  return value ? value.replace(/\/+$/, '') : '';
}

function remoteSegment(value) {
  return encodeURIComponent(value);
}

function responseError(message, response) {
  const error = new Error(`${message} (${response.status} ${response.statusText}).`);
  error.status = response.status;
  return error;
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class NextcloudUploader {
  constructor() {
    this.enabled = process.env.NEXTCLOUD_ENABLED === 'true';
    this.url = configuredUrl(process.env.NEXTCLOUD_URL);
    this.username = process.env.NEXTCLOUD_USERNAME || '';
    this.password = process.env.NEXTCLOUD_APP_PASSWORD || '';
    this.basePath = (process.env.NEXTCLOUD_BASE_PATH || 'ekia').replace(/^\/+|\/+$/g, '');
    this.timeoutMs = Number.parseInt(process.env.NEXTCLOUD_REQUEST_TIMEOUT_MS || '30000', 10);
    this.retryAttempts = Math.max(1, Number.parseInt(process.env.NEXTCLOUD_RETRY_ATTEMPTS || '3', 10) || 3);
    this.retryDelayMs = Math.max(0, Number.parseInt(process.env.NEXTCLOUD_RETRY_DELAY_MS || '2000', 10) || 2000);
    this.publicShareEnabled = process.env.NEXTCLOUD_PUBLIC_SHARE !== 'false';
    if (this.enabled && (!this.url || !this.username || !this.password)) {
      throw new Error('NEXTCLOUD_URL, NEXTCLOUD_USERNAME, dan NEXTCLOUD_APP_PASSWORD wajib diisi saat NEXTCLOUD_ENABLED=true.');
    }
  }

  async upload(buffer, relativePath, contentType = 'application/octet-stream', basePath = this.basePath) {
    if (!this.enabled) return { uploaded: false };
    const remotePath = [basePath, ...relativePath.split(/[\\/]/)].filter(Boolean);
    const parent = remotePath.slice(0, -1);
    const destination = remotePath.join('/');

    for (let attempt = 1; attempt <= this.retryAttempts; attempt += 1) {
      try {
        for (let index = 1; index <= parent.length; index += 1) await this.request('MKCOL', parent.slice(0, index));
        const response = await this.request('PUT', remotePath, buffer, { 'content-type': contentType });
        if (!response.ok) throw responseError('Nextcloud menolak upload', response);
        return { uploaded: true, remotePath: destination };
      } catch (error) {
        if (error.status !== 423) throw error;
        if (attempt === this.retryAttempts) {
          console.warn(`Upload Nextcloud dilewati setelah ${attempt} percobaan karena folder terkunci: ${destination}`);
          return { uploaded: false, skippedLocked: true, remotePath: destination };
        }

        const delay = this.retryDelayMs * (2 ** (attempt - 1));
        console.warn(`Folder Nextcloud terkunci; mengulang upload ${attempt + 1}/${this.retryAttempts} dalam ${delay} ms: ${destination}`);
        await pause(delay);
      }
    }
  }

  async createPublicShare(relativePath, basePath = this.basePath) {
    if (!this.enabled || !this.publicShareEnabled) return null;
    const pathForShare = `/${[basePath, ...relativePath.split(/[\\/]/)].filter(Boolean).join('/')}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Number.isFinite(this.timeoutMs) ? this.timeoutMs : 30000);
    try {
      const response = await fetch(`${this.url}/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}`,
          'OCS-APIRequest': 'true',
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json'
        },
        body: new URLSearchParams({ path: pathForShare, shareType: '3', permissions: '1' }),
        signal: controller.signal
      });
      const payload = await response.json().catch(() => null);
      const shareUrl = payload?.ocs?.data?.url;
      if (!response.ok || !shareUrl) {
        throw new Error(`Tidak dapat membuat link publik Nextcloud (${response.status} ${response.statusText}).`);
      }
      return shareUrl;
    } finally {
      clearTimeout(timeout);
    }
  }

  async request(method, segments, body, headers = {}) {
    const endpoint = `${this.url}/remote.php/dav/files/${remoteSegment(this.username)}/${segments.map(remoteSegment).join('/')}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Number.isFinite(this.timeoutMs) ? this.timeoutMs : 30000);
    try {
      const response = await fetch(endpoint, { method, body, headers: { authorization: `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}`, ...headers }, signal: controller.signal });
      if (method === 'MKCOL' && (response.status === 201 || response.status === 405)) return response;
      if (method === 'MKCOL' && !response.ok) throw responseError('Tidak dapat membuat folder Nextcloud', response);
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }
}
