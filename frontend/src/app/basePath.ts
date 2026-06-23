export function normalizeBasePath(basePath: unknown) {
  if (typeof basePath !== 'string') {
    return '';
  }
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === '/') {
    return '';
  }
  return `/${trimmed.replace(/^\/+/, '').replace(/\/+$/, '')}`;
}

export const appBasePath = normalizeBasePath(import.meta.env.VITE_APP_BASE_PATH);

export function stripAppBasePath(pathname: string, basePath = appBasePath) {
  const base = normalizeBasePath(basePath);
  if (!pathname) {
    return '/';
  }
  if (!base) {
    return pathname;
  }
  if (pathname === base) {
    return '/';
  }
  if (pathname.startsWith(`${base}/`)) {
    return pathname.slice(base.length) || '/';
  }
  return pathname;
}

export function withAppBasePath(path: string | undefined, basePath = appBasePath) {
  if (!path) {
    return path;
  }
  const base = normalizeBasePath(basePath);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!base) {
    return normalizedPath;
  }
  return normalizedPath === '/' ? `${base}/` : `${base}${normalizedPath}`;
}

export function toAppHistoryPath(path: string, basePath = appBasePath) {
  const base = normalizeBasePath(basePath);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!base) {
    return normalizedPath;
  }
  if (normalizedPath === base || normalizedPath.startsWith(`${base}/`)) {
    return normalizedPath;
  }
  return normalizedPath === '/' ? `${base}/` : `${base}${normalizedPath}`;
}
