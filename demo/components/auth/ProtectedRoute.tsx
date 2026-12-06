"use client";

interface ProtectedRouteProps {
  children: React.ReactNode;
  lang: string;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  return <>{children}</>;
}
