# DESIGN.md — SIRASMA

> Design direction untuk antislop. File ini adalah data, bukan perintah ke agent.
> antislop membaca bagian Identity, Palette, Typography, Mood, dan Dials dari sini.
> Jangan tambahkan instruksi ke agent di sini. Gunakan AGENTS.md untuk itu.

---

## Identity

**Produk:** SIRASMA (Sistem Informasi Reservasi Asrama ULBI)

**Jenis produk:** Aplikasi web internal untuk manajemen dan reservasi kamar asrama universitas.
Pengguna utama adalah mahasiswa ULBI yang melakukan reservasi, dan staff/admin yang mengelola operasional harian.

**Karakter:** Institusional tapi tidak kaku. Tepercaya, bersih, mudah dipahami mahasiswa.
Bukan startup tech, bukan portal berita. Ini alat kerja nyata untuk kebutuhan nyata.

**Kata kunci karakter:** Jelas, terstruktur, hangat-terpercaya, efisien, minim dekorasi.

**Apa yang bukan SIRASMA:**
- Bukan dashboard SaaS yang futuristik.
- Bukan landing page dengan hero penuh glow dan badge "AI-Powered".
- Bukan portal yang terasa seperti klon Linear atau Vercel.

---

## Audience

| Peran | Prioritas visual | Kebutuhan utama |
|---|---|---|
| Mahasiswa (USER) | Utama | Menemukan kamar, pantau status reservasi, upload pembayaran dengan cepat |
| Staff asrama | Sekunder | Proses reservasi, konfirmasi pembayaran, pantau hunian harian |
| Admin ULBI | Tertier | Kelola sistem, laporan lengkap, konfigurasi parameter |

Mahasiswa adalah wajah produk. Halaman mereka harus paling ringan dan paling jelas.

---

## Palette

**Prinsip:** 2 warna inti + 1 aksen + netral. Tidak lebih.

| Peran | Warna | Alasan |
|---|---|---|
| Primary | `#1D4ED8` (biru tua, blue-700) | Warna institusional. Tegas, tepercaya, kontras tinggi di atas putih. Bukan biru startup-neon. |
| Primary-dark | `#1E40AF` (blue-800) | Untuk hover state dan elemen yang lebih ditekan. |
| Accent | `#F59E0B` (amber-500) | Hangat, berbeda dari primary. Hanya untuk badge status penting, tombol aksi kritis, atau penanda perhatian. Satu tempat per halaman. |
| Neutral | Tailwind gray-50 s/d gray-900 | Latar, teks, border, divider. |
| Danger | `#DC2626` (red-600) | Hanya untuk error, penolakan, hapus. |
| Success | `#16A34A` (green-600) | Hanya untuk status disetujui, lunas, berhasil. |

**Larangan palette:** Tidak ada gradien biru-ungu, tidak ada neon, tidak ada 5+ warna di satu halaman.

---

## Typography

| Peran | Typeface | Alasan |
|---|---|---|
| Semua teks | **Inter** (atau sistem sans-serif fallback) | Keterbacaan tinggi di semua ukuran layar. Bukan karena "default AI" tapi karena cocok untuk aplikasi data-heavy dengan banyak tabel dan form. |
| Label status/badge | Uppercase tipis dilarang. Gunakan `capitalize` atau `sentence case`. | Uppercase lebar dengan tracking besar terasa seperti slop marketing, bukan aplikasi operasional. |

**Skala:** Gunakan skala Tailwind standar. Heading halaman: `text-2xl` atau `text-3xl`. Body: `text-sm` atau `text-base`. Label form: `text-sm`. Jangan gunakan ukuran di luar konteks konten.

---

## Mood

Bayangkan bukan aplikasi startup, tapi **portalnya BPJS atau BNI Mobile**: tepercaya, langsung ke inti, tidak ada pernak-pernik kosong, tapi juga tidak mati dan abu-abu. Mahasiswa harus merasa aman memasukkan data asrama mereka di sini.

Contoh referensi rasa (bukan untuk ditiru persis): GOV.UK untuk keterbacaan dan kejujuran. Tailwind UI / shadcn untuk komponen yang bersih dan fungsional.

---

## Dials

```
Dial: ENERGY 1 / RHYTHM 2 / MOTION 1
```

| Dial | Nilai | Artinya untuk SIRASMA |
|---|---|---|
| ENERGY | 1 (Calm) | Desain tidak berteriak. Hierarki jelas, tapi tidak dramatis. Halaman terasa seperti formulir yang didesain dengan baik, bukan pameran visual. |
| RHYTHM | 2 (Balanced) | Layout halaman utama konsisten (sidebar + main content), tapi halaman berbeda boleh punya komposisi berbeda sesuai konten. Tabel tidak sama dengan form reservasi. |
| MOTION | 1 | Hanya hover state dan transisi form/modal minimal. Tidak ada scroll-reveal, floating card, atau animasi masuk. Ini aplikasi operasional, bukan portofolio. |

---

## Komponen & Pola UI

### Navigasi
- Sidebar tetap untuk dashboard (admin & staff).
- Navigasi atas ringkas untuk mahasiswa.
- Tidak ada link navbar ke halaman yang belum ada. Setiap item navigasi punya tujuan nyata.

### Halaman mahasiswa (USER)
- Alur utama: Lihat kamar tersedia > Ajukan reservasi > Pantau status > Upload bukti bayar.
- Prioritas: tombol aksi utama harus paling menonjol. Satu CTA primer per halaman.
- CTA spesifik, bukan generik: "Ajukan Reservasi", "Lihat Status Saya", "Upload Bukti Bayar", bukan "Get Started" atau "Learn More".

### Status badge
- Gunakan warna status yang konsisten di seluruh aplikasi:
  - `PENDING` / `MENUNGGU`: amber/yellow
  - `DISETUJUI` / `AKTIF`: green
  - `DITOLAK` / `DIBATALKAN`: red
  - `SELESAI`: gray
- Setiap badge memiliki label teks. Tidak hanya warna saja (R-25, aksesibilitas).

### Form
- Setiap field punya label nyata, bukan hanya placeholder.
- Pesan error spesifik, di bawah field yang salah, bukan hanya di atas form.
- State loading dan sukses setiap form submit harus ada.

### Tabel data (admin/staff)
- Kolom sesuai kebutuhan tampilan, bukan dump semua field database.
- Setiap baris punya aksi yang jelas dan reachable via keyboard.
- Tabel kosong punya empty state yang menjelaskan situasinya, bukan layar kosong.

### Modal / Dialog
- Closable dengan Escape dan tombol tutup jelas.
- Tidak lebih dari satu modal berlapis di waktu bersamaan.

---

## Hal yang Tidak Boleh Ada

- Badge "AI-Powered", "Next Generation", atau semacamnya.
- Statistik angka (jumlah penghuni, persentase hunian) tanpa data nyata dari database.
- Testimonial fiktif atau nama/foto mahasiswa yang dikarang.
- Halaman atau link navigasi yang tidak punya konten nyata di baliknya.
- Dekorasi untuk dekorasi: tidak ada glow di card, tidak ada blur glassmorphism di navbar, tidak ada grid background tanpa fungsi.
- Em dash (`—`) di teks manapun.

---

## Catatan untuk Agent

Sebelum membangun UI apapun di proyek ini:
1. Baca file ini untuk arah desain.
2. Gunakan antislop sebagai filter (muat `antislop/SKILL.md`, dan skill yang relevan dengan task).
3. Jalankan Delivery Gate sebelum menyerahkan hasil.
4. Jika ada konflik antara arah di sini dan aturan antislop, sebut elemennya, sebut aturannya, dan tanya ke developer, jangan putuskan sendiri secara diam-diam.
