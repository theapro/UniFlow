import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const locales = ["en", "uz"];
const defaultLocale = "en";

function getLocale(request: NextRequest): string {
  const pathname = request.nextUrl.pathname;
  const pathnameLocale = locales.find(
    (locale) => pathname.startsWith(`/${locale}/`) || pathname === `/${locale}`,
  );
  if (pathnameLocale) return pathnameLocale;

  const acceptLanguage = request.headers.get("accept-language");
  if (acceptLanguage) {
    const locale = locales.find((l) => acceptLanguage.includes(l));
    if (locale) return locale;
  }

  return defaultLocale;
}

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (pathname === "/") {
    return NextResponse.redirect(
      new URL(`/${getLocale(request)}/dashboard`, request.url),
    );
  }

  const pathnameHasLocale = locales.some(
    (locale) => pathname.startsWith(`/${locale}/`) || pathname === `/${locale}`,
  );

  if (!pathnameHasLocale) {
    const locale = getLocale(request);
    request.nextUrl.pathname = `/${locale}${pathname}`;
    return NextResponse.redirect(request.nextUrl);
  }

  const withoutLocale = pathname.replace(/^\/(en|uz)/, "");
  if (withoutLocale === "" || withoutLocale === "/" || withoutLocale.startsWith("/login")) {
    return NextResponse.redirect(
      new URL(`/${getLocale(request)}/dashboard`, request.url),
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
