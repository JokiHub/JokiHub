export const games = [
  { id: 'mlbb', name: 'Mobile Legends', short: 'MLBB', category: 'MOBA', image: 'game-0', color: '#818cf8', emblem: 'swords' },
  { id: 'freefire', name: 'Free Fire', short: 'Free Fire', category: 'BATTLE ROYALE', image: 'game-1', color: '#fb7185', emblem: 'crosshair' },
  { id: 'pubg', name: 'PUBG Mobile', short: 'PUBG Mobile', category: 'BATTLE ROYALE', image: 'game-2', color: '#fbbf24', emblem: 'target' },
  { id: 'genshin', name: 'Genshin Impact', short: 'Genshin', category: 'RPG', image: 'game-3', color: '#c084fc', emblem: 'sparkles' },
]

export const categories = ['Rank Boost', 'Duo Queue', 'Coaching', 'Farming']

export const otherCategories = ['Desain & Editing', 'Jasa Digital', 'Top Up & Item', 'Joki Tugas & Konten', 'Lainnya']

export const samples = [
  { id: 'sample-mlbb', game: 'mlbb', category: 'Rank Boost', listingType: 'joki', title: 'Push Rank Mythic Glory', seller: 'MythicSlayer', price: 45000, durationHours: 48, completedOrders: 142, winRate: 98, activeOrders: 1, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan untuk naik peringkat dari Epic hingga Mythic. Tentukan target dan jadwal bermain bersama penjoki.', sample: true },
  { id: 'sample-freefire', game: 'freefire', category: 'Rank Boost', listingType: 'joki', title: 'Push Rank ke Grandmaster', seller: 'BooyahPro', price: 50000, durationHours: 72, completedOrders: 96, winRate: 96, activeOrders: 0, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan push rank Free Fire dari Heroic ke Grandmaster. Main cepat dan aman bersama penjoki.', sample: true },
  { id: 'sample-pubg', game: 'pubg', category: 'Rank Boost', listingType: 'joki', title: 'Road to Ace Dominator', seller: 'DropZone', price: 55000, durationHours: 48, completedOrders: 84, winRate: 95, activeOrders: 2, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan push rank PUBG Mobile untuk target Ace Dominator.', sample: true },
  { id: 'sample-genshin', game: 'genshin', category: 'Farming', listingType: 'joki', title: 'Spiral Abyss & Eksplorasi', seller: 'AstraPilot', price: 35000, durationHours: 48, completedOrders: 118, winRate: 100, activeOrders: 0, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan untuk menuntaskan eksplorasi dan target Spiral Abyss.', sample: true },
]

export const otherSamples = [
  { id: 'sample-other-design', game: 'other', category: 'Desain & Editing', listingType: 'other', sellerRole: 'merchant', title: 'Edit Video Reels & Thumbnail Gaming', seller: 'StudioKreatif', price: 35000, durationHours: 48, completedOrders: 64, winRate: 98, activeOrders: 1, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan Jasa Lain dari merchant atau penjoki untuk editing video pendek, highlight montage, dan thumbnail.', sample: true },
  { id: 'sample-other-digital', game: 'other', category: 'Jasa Digital', listingType: 'other', sellerRole: 'booster', title: 'Setup Overlay Streaming & Bot Discord', seller: 'StreamLab', price: 50000, durationHours: 48, completedOrders: 41, winRate: 97, activeOrders: 0, maxActiveOrders: 5, slotFull: false, description: 'Contoh jasa digital seperti setting OBS, overlay live streaming, hingga konfigurasi bot komunitas Discord.', sample: true },
  { id: 'sample-other-topup', game: 'other', category: 'Top Up & Item', listingType: 'other', sellerRole: 'merchant', title: 'Layanan Titip Beli & Konsultasi Akun', seller: 'JoiMerchant', price: 25000, durationHours: 24, completedOrders: 89, winRate: 99, activeOrders: 0, maxActiveOrders: 5, slotFull: false, description: 'Contoh layanan lain yang ditawarkan oleh merchant resmi terverifikasi dengan sistem escrow JokiHub.', sample: true },
]
