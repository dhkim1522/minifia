// 메신저 안 브라우저에서 열린 링크를 바깥 브라우저로 넘긴다(결정 0133).
// 바깥으로 여는 방법이 공개된 앱만 다룬다. 그 밖의 앱에서는 안내를 띄우지 않는다.
export function externalBrowserUrl(userAgent: string, href: string): string | null {
  if (/KAKAOTALK/i.test(userAgent)) return `kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`;
  if (/\bLine\//i.test(userAgent)) {
    const url = new URL(href);
    url.searchParams.set("openExternalBrowser", "1");
    return url.toString();
  }
  return null;
}
