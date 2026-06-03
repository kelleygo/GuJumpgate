// data/names.js — Japanese (romaji) name lists for random generation

const FIRST_NAMES = [
  'Haruto', 'Yuto', 'Sota', 'Yuki', 'Hayato', 'Haruki', 'Ryusei', 'Kaito', 'Sora', 'Riku',
  'Ren', 'Hinata', 'Itsuki', 'Takumi', 'Kenta', 'Daiki', 'Shota', 'Kohei', 'Naoki', 'Tatsuya',
  'Yui', 'Aoi', 'Hina', 'Sakura', 'Mei', 'Yuna', 'Rin', 'Akari', 'Hana', 'Mio',
  'Saki', 'Nanami', 'Honoka', 'Kanna', 'Misaki', 'Yuka', 'Ayaka', 'Risa', 'Haruka', 'Moe',
];

const LAST_NAMES = [
  'Sato', 'Suzuki', 'Takahashi', 'Tanaka', 'Watanabe', 'Ito', 'Yamamoto', 'Nakamura', 'Kobayashi', 'Kato',
  'Yoshida', 'Yamada', 'Sasaki', 'Yamaguchi', 'Matsumoto', 'Inoue', 'Kimura', 'Hayashi', 'Shimizu', 'Saito',
  'Mori', 'Abe', 'Ikeda', 'Hashimoto', 'Ishikawa', 'Yamazaki', 'Ogawa', 'Goto', 'Okada', 'Hasegawa',
];

/**
 * Generate a random full name.
 * @returns {{ firstName: string, lastName: string }}
 */
function generateRandomName() {
  const firstName = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
  const lastName = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
  return { firstName, lastName };
}

/**
 * Generate a random birthday (age 19-25).
 * @returns {{ year: number, month: number, day: number }}
 */
function generateRandomBirthday() {
  const currentYear = new Date().getFullYear();
  const age = 19 + Math.floor(Math.random() * 7); // 19 to 25
  const year = currentYear - age;
  const month = 1 + Math.floor(Math.random() * 12); // 1 to 12
  const maxDay = new Date(year, month, 0).getDate(); // days in that month
  const day = 1 + Math.floor(Math.random() * maxDay);
  return { year, month, day };
}
