export function publicPath(pathname: string): string {
  return pathname.replace(/\/index\.html$|\.html$|\/$/, '') || '/';
}
