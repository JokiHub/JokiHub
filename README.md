# JokiHub

JokiHub adalah marketplace jasa joki game berbahasa Indonesia. Pemain bisa menjelajah game, memesan jasa, berkomunikasi dalam pesanan, dan mengonfirmasi hasil. Penjoki mengelola layanan dan profil publik. Merchant memproses transfer bank manual, sedangkan admin dan asisten menangani operasional marketplace sesuai aksesnya.

## Menjalankan proyek

- Gunakan Node.js 24 dan instal dependensi dengan `npm ci`.
- Untuk membuka antarmuka lokal, jalankan `npm run dev`. Katalog contoh tersedia ketika backend belum terhubung.
- Untuk emulasi Netlify Server dan Database, jalankan `netlify dev --port 8889` dengan proyek Netlify yang ditautkan. Uji login dan callback Identity di deploy HTTPS yang terhubung karena Identity tidak berjalan penuh di server lokal.
- Deploy Netlify menggunakan `netlify.toml`. Proyek memakai Vite, JavaScript, CSS, Netlify Server, Netlify Identity, PostgreSQL Netlify Database, Drizzle ORM, dan Netlify Blobs. Migrasi disimpan di `netlify/database/migrations/`.
- Vercel dapat menyajikan antarmuka statis Vite, tetapi akun, dashboard, dan transaksi bergantung pada layanan Netlify. Supabase tidak digunakan.

## Operasional dan verifikasi

- Akun admin ditentukan oleh peran Identity `admin` atau alamat email terverifikasi yang cocok dengan `RANKFORGE_ADMIN_EMAIL`. Admin bisa menjadikan akun pemain tanpa saldo atau transaksi terbuka sebagai asisten.
- Pendaftaran email dan pemulihan kata sandi menggunakan Identity. Tombol OAuth mengikuti provider yang aktif di proyek.
- Pemain, penjoki, dan merchant mengunggah foto KTP atau identitas resmi dari **Dashboard → Verifikasi**. Admin memeriksa antrean secara manual; penolakan wajib disertai alasan dan pengguna dapat mengunggah ulang. Persetujuan lama tetap berlaku. Pengajuan lama yang belum diputuskan perlu mengunggah foto dari dashboard.
- Foto disimpan di Netlify Blobs privat, terpisah dari bukti transfer dan dengan penyimpanan produksi yang terpisah dari pratinjau. Tautan untuk membuka foto hanya berlaku dua menit dan memerlukan akun pemilik atau admin yang meminta tautannya. Gunakan gambar uji, bukan dokumen asli, di deploy pratinjau.
- Penarikan saldo hanya tersedia bagi akun terverifikasi. Profil publik penjoki dan iklan merchant juga tetap memerlukan persetujuan verifikasi. Gunakan bukti transfer hanya untuk rekonsiliasi.
- Transfer bank dinonaktifkan secara default. Setelah pengujian dan peninjauan kepatuhan, admin mengisi rekening platform dan mengaktifkan transfer di pengaturan. Tidak ada API bank atau transfer otomatis: pengirim menyelesaikan transfer di luar situs, mengunggah bukti dan ID referensi, lalu penerima memeriksa mutasi bank sebelum menyetujui saldo.
- Biaya awal adalah 10% dan komisi referral adalah 5% dari nilai pesanan jasa yang selesai, dipotong dari biaya platform. Deposit dan penarikan tidak menghasilkan komisi. Tarif yang berlaku disimpan saat pesanan dibuat.

## Skenario uji pada deploy uji coba

1. Buat akun pemain, merchant, penjoki, admin, dan asisten. Uji pendaftaran, pemulihan kata sandi, dan isolasi hak akses setiap peran.
2. Dengan foto uji, uji unggah, penolakan beralasan, unggah ulang, dan persetujuan untuk pemain, penjoki, dan merchant. Pastikan asisten dan akun lain tidak dapat melihat foto; uji pula tautan kedaluwarsa. Aktifkan transfer hanya untuk uji internal dan pastikan penarikan ditolak sebelum KYC disetujui. Pastikan setiap perubahan saldo mengikuti konfirmasi dan pemeriksaan bukti.
3. Pesan jasa, periksa bahwa saldo benar-benar ditahan, lalu uji penyelesaian dan banding. Kirim ulang permintaan dan referensi yang sama untuk memastikan perubahan saldo tidak terulang.
4. Periksa chat, ulasan, penghentian akun, tiket, aturan referral, serta kecocokan jumlah transaksi di laporan dan CSV sebelum melayani pengguna dengan dana nyata.
