import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "BicaraFoto - Video Bicara dari Foto",
  description:
    "Buat video bicara dari satu foto, satu naskah, dan pilihan suara. Diproses lokal di komputer Anda, gratis, tanpa GPU.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        <header className="site-header">
          <div className="site-header-inner">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden="true">
                B
              </span>
              BicaraFoto
            </Link>
            <Link href="/baru" className="btn btn-primary btn-sm">
              Proyek Baru
            </Link>
          </div>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          BicaraFoto - video bicara dari foto, naskah, dan suara. Semua diproses di komputer Anda.
        </footer>
      </body>
    </html>
  );
}
