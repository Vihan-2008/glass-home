/*
 * Well-known apps: name matching, brand colour, category and the Samsung
 * store IDs the monitor's REST API accepts. Shared by the launcher (browser
 * globals GLASS_CATALOG / GLASS_HOME_APPS) and the PC bridge (CommonJS).
 * ES5 so it runs on older Tizen web engines.
 *
 * `re`  - matched (case-insensitive) against the app name the monitor reports.
 * `ids` - Samsung store IDs, newest first (they differ between model years).
 *         Empty when no ID is published: those apps are opened through Glass,
 *         which reads the real ID from the monitor itself.
 */
(function (root) {
  'use strict';

  // The apps on the Home screen and in the phone remote, in this order.
  var HOME_APPS = ['netflix', 'prime', 'youtube', 'appletv', 'jiohotstar', 'sonyliv', 'fancode', 'spotify', 'browser'];

  // Tile art: `logo` (relative to launcher/), tile background `bg`, and how the
  // logo is sized - `fit: 'w'` = percent of tile width, `'h'` = of tile height.
  // `crop` trims an icon's own border and fades its sides into the tile.
  // Store IDs for JioHotstar, Sony LIV and FanCode were read from the M7 itself.
  var CATALOG = [
    { key: 'netflix',    name: 'Netflix',     re: '^netflix',                   ids: ['3201907018807', '11101200001'], color: '#E50914', kind: 'Movies & TV',
      logo: 'logos/netflix.svg', bg: '#000000', fit: 'w', size: 74 },
    { key: 'prime',      name: 'Prime Video', re: '^(amazon )?prime video',     ids: ['3201910019365', '3201512006785'], color: '#1A98FF', kind: 'Movies & TV',
      logo: 'logos/prime-white.svg', bg: 'linear-gradient(160deg, #183563 0%, #07111f 100%)', fit: 'w', size: 70 },
    { key: 'youtube',    name: 'YouTube',     re: '^youtube$',                  ids: ['111299001912'],                 color: '#FF0033', kind: 'Video',
      logo: 'logos/youtube.svg', bg: '#ffffff', fit: 'w', size: 78 },
    { key: 'appletv',    name: 'Apple TV',    re: '^apple tv',                  ids: ['3201807016597'],                color: '#3A3A3C', kind: 'Movies & TV',
      logo: 'logos/appletv-white.svg', bg: '#000000', fit: 'w', size: 50 },
    { key: 'jiohotstar', name: 'JioHotstar',  re: '^(jio ?hotstar|disney\\+? ?hotstar|hotstar)', ids: ['3201711015117'], color: '#1B2C8F', kind: 'Movies, TV & Sports',
      logo: 'logos/jiohotstar-white.png', bg: 'linear-gradient(160deg, #2038b0 0%, #0b1240 100%)', fit: 'w', size: 82 },
    { key: 'sonyliv',    name: 'Sony LIV',    re: '^sony ?liv',                 ids: ['3201709014748'],                color: '#E3A21A', kind: 'Movies, TV & Sports',
      logo: 'logos/sonyliv.png', bg: '#0a0612', fit: 'h', size: 106, crop: true },
    { key: 'fancode',    name: 'FanCode',     re: '^fan ?code',                 ids: ['3202206027815'],                color: '#FF5000', kind: 'Live Sports',
      logo: 'logos/fancode.svg', bg: '#FF5000', fit: 'h', size: 86 },
    { key: 'spotify',    name: 'Spotify',     re: '^spotify\\b',                ids: ['3201606009684'],                color: '#1DB954', kind: 'Music',
      logo: 'logos/spotify.svg', bg: '#000000', fit: 'w', size: 72 },
    { key: 'browser',    name: 'Internet',    re: '^(internet|samsung internet|web browser)$', ids: ['3201907018784', 'org.tizen.browser', '3202010022079'], color: '#5B5BD6', kind: 'Web',
      logo: 'logos/browser.svg', bg: 'linear-gradient(160deg, #2e2478 0%, #120c33 100%)', fit: 'h', size: 72 },

    // Not on Home by default; shown if you turn on "Other apps" in Glass settings.
    { key: 'disney',     name: 'Disney+',     re: '^disney(?!.*hotstar)',       ids: ['3202204027038', '3202009021709', '3201901017640'], color: '#0E47A1', kind: 'Movies & TV' },
    { key: 'max',        name: 'Max',         re: '^(hbo )?max$',               ids: ['3202301029760', '3201601007230'], color: '#002BE7', kind: 'Movies & TV' },
    { key: 'zee5',       name: 'ZEE5',        re: '^zee ?5',                    ids: ['3201810017104'],                color: '#8230C6', kind: 'Movies & TV' },
    { key: 'plex',       name: 'Plex',        re: '^plex',                      ids: ['3201512006963'],                color: '#E5A00D', kind: 'Your Media' },
    { key: 'applemusic', name: 'Apple Music', re: '^apple music',               ids: ['3201908019041'],                color: '#FA2D48', kind: 'Music' },
    { key: 'twitch',     name: 'Twitch',      re: '^twitch',                    ids: ['3202203026841'],                color: '#9146FF', kind: 'Live' },
    { key: 'xbox',       name: 'Xbox',        re: '^xbox',                      ids: ['3202203026799'],                color: '#107C10', kind: 'Games' }
  ];

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CATALOG: CATALOG, HOME_APPS: HOME_APPS };
  } else {
    root.GLASS_CATALOG = CATALOG;
    root.GLASS_HOME_APPS = HOME_APPS;
  }
})(this);
