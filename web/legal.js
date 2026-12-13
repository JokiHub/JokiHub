const documents = {
  '/syarat-ketentuan': {
    title: 'Syarat & Ketentuan',
    updated: '13 Desember 2026',
    intro: 'Syarat ini menjelaskan penggunaan JokiHub sebagai marketplace untuk layanan joki game dan jasa digital.',
    sections: [
      ['Penggunaan platform', 'Pengguna wajib berusia dan memiliki kewenangan yang cukup untuk membuat akun, memberikan informasi yang benar, menjaga keamanan kredensial, dan menggunakan layanan sesuai hukum serta aturan platform pihak ketiga yang berlaku. Jangan membagikan kata sandi atau kode verifikasi akun game kepada penyedia jasa.'],
      ['Pesanan dan pembayaran', 'Rincian layanan, harga, durasi, dan komunikasi pesanan ditampilkan sebelum pesanan dibuat. Pembayaran pesanan menggunakan mekanisme saldo tertahan (escrow) JokiHub. Saldo diteruskan sesuai status pesanan dan proses konfirmasi yang tersedia di aplikasi.'],
      ['Peran JokiHub', 'JokiHub menyediakan sarana untuk menemukan penyedia jasa, mengelola pesanan, dan menyampaikan kendala. Penyedia jasa bertanggung jawab atas informasi penawaran dan pelaksanaan layanan. JokiHub dapat membatasi akun atau penawaran yang melanggar ketentuan, membahayakan pengguna, atau terindikasi penipuan.'],
      ['Sengketa dan perubahan', 'Jika terjadi masalah, gunakan fitur bantuan atau pengajuan banding pada pesanan agar bukti dan riwayat dapat ditinjau. Syarat dapat diperbarui untuk mencerminkan perubahan layanan atau kewajiban hukum. Perubahan berlaku setelah dipublikasikan pada halaman ini.'],
    ],
  },
  '/kebijakan-privasi': {
    title: 'Kebijakan Privasi',
    updated: '13 Desember 2026',
    intro: 'Kebijakan ini menjelaskan data yang diproses JokiHub untuk menjalankan marketplace dan melindungi transaksi.',
    sections: [
      ['Data yang kami proses', 'Data dapat mencakup nama panggilan, alamat email, nomor kontak yang Anda tambahkan, informasi akun dan pesanan, pesan dukungan, serta data verifikasi identitas yang Anda kirimkan. Data teknis dasar seperti waktu akses dan informasi perangkat juga dapat diproses untuk menjaga keamanan layanan.'],
      ['Cara penggunaan', 'Data digunakan untuk membuat dan mengamankan akun, menampilkan profil dan penawaran sesuai pilihan Anda, mengelola pesanan serta saldo, mengirim pemberitahuan penting, meninjau sengketa, mencegah penyalahgunaan, dan memenuhi kewajiban hukum. Dokumen verifikasi identitas dibatasi untuk proses peninjauan yang berwenang.'],
      ['Pembagian dan penyimpanan', 'Data hanya dibagikan ketika diperlukan untuk menjalankan fitur yang Anda minta, memproses transaksi, menjaga keamanan, atau memenuhi kewajiban hukum. Kami tidak menjual data pribadi. Data disimpan selama diperlukan untuk tujuan tersebut dan dapat dipertahankan lebih lama bila diwajibkan oleh hukum atau diperlukan untuk menyelesaikan sengketa.'],
      ['Pilihan dan permintaan', 'Anda dapat memperbarui data profil melalui dashboard. Untuk pertanyaan privasi, koreksi, atau permintaan terkait data, hubungi pengelola melalui kontak resmi pada footer. Beberapa data transaksi atau verifikasi mungkin perlu dipertahankan untuk keamanan dan kewajiban pencatatan.'],
    ],
  },
  '/kebijakan-pengembalian': {
    title: 'Kebijakan Pengembalian Dana',
    updated: '13 Desember 2026',
    intro: 'Pengembalian dana ditangani berdasarkan status transaksi, bukti yang tersedia, dan hasil peninjauan sesuai alur di JokiHub.',
    sections: [
      ['Pesanan belum diterima atau dibatalkan', 'Jika penyedia tidak menerima pesanan dalam batas waktu aplikasi atau pesanan dibatalkan sesuai alur yang berlaku, saldo yang masih tertahan diproses kembali ke saldo pengguna sesuai status transaksi. Periksa riwayat pesanan dan dompet untuk hasil pemrosesan.'],
      ['Kendala saat layanan berlangsung', 'Jika layanan tidak berjalan sesuai rincian, ajukan banding atau hubungi bantuan melalui pesanan sebelum mengonfirmasi penyelesaian. Sertakan bukti yang relevan. JokiHub meninjau riwayat pesanan dan bukti dari pihak terkait sebelum menentukan tindakan pada saldo tertahan.'],
      ['Pesanan telah selesai', 'Setelah pesanan dikonfirmasi selesai dan saldo diteruskan kepada penyedia, pengembalian tidak otomatis tersedia. Pengguna tetap dapat mengajukan peninjauan jika terdapat dugaan penipuan atau masalah yang dapat dibuktikan.'],
      ['Waktu dan cakupan', 'Waktu penyelesaian dapat bergantung pada pemeriksaan dan status transaksi. Kebijakan ini berlaku untuk saldo dan transaksi yang tercatat di JokiHub; biaya atau pembayaran di luar platform perlu diselesaikan langsung dengan penyedia terkait. Hubungi pengelola melalui kontak resmi pada footer jika status belum jelas.'],
    ],
  },
}

export function legalPage(path) {
  const policy = documents[path]
  if (!policy) return null
  const title = policy.title
  window.document.title = `${title} — JokiHub`
  return `<article class="legal-page"><a class="link-btn legal-back" href="/" data-link>← Kembali ke JokiHub</a><p class="legal-eyebrow">JOKIHUB · KEBIJAKAN</p><h1>${title}</h1><p class="legal-intro">${policy.intro}</p><p class="legal-updated">Terakhir diperbarui: ${policy.updated}</p><div class="legal-sections">${policy.sections.map(([heading, body]) => `<section><h2>${heading}</h2><p>${body}</p></section>`).join('')}</div><p class="legal-contact-note">Pertanyaan tentang dokumen ini? Hubungi layanan pelanggan melalui kontak resmi di footer.</p></article>`
}
