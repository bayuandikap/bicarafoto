import type { Metadata } from "next";
import Link from "next/link";
import NewProjectForm from "@/components/NewProjectForm";

export const metadata: Metadata = {
  title: "Proyek Baru - BicaraFoto",
};

export default function NewProjectPage() {
  return (
    <div className="container">
      <Link href="/" className="back-link">
        &larr; Semua Proyek
      </Link>
      <div className="page-head">
        <h1>Proyek Baru</h1>
        <p className="lead">
          Isi judul, unggah satu foto wajah, pilih suara, lalu tulis naskah yang akan diucapkan.
        </p>
      </div>
      <NewProjectForm />
    </div>
  );
}
