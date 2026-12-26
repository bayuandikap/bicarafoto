import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container">
      <div className="card not-found">
        <h1>Halaman tidak ditemukan</h1>
        <p>Proyek atau halaman yang Anda cari tidak ada.</p>
        <Link href="/" className="btn btn-primary">
          Kembali ke daftar proyek
        </Link>
      </div>
    </div>
  );
}
