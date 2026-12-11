'use strict';
// Recognises advertising links and banner images so they never show up in
// "เว็บวิดีโอ", "ดึงจากเว็บ" or the extension's video list.
// The same lists are copied into extension/background.js (the extension can't load this file).

// Ad networks, trackers and pop-under/banner servers (matched against the host and its parents).
const AD_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'google-analytics.com',
  'googletagmanager.com', 'googletagservices.com', 'adnxs.com', 'adsrvr.org', 'amazon-adsystem.com', 'criteo.com',
  'criteo.net', 'taboola.com', 'outbrain.com', 'pubmatic.com', 'rubiconproject.com', 'openx.net', 'casalemedia.com',
  'smartadserver.com', 'adform.net', 'yieldmo.com', 'moatads.com', 'scorecardresearch.com', 'facebook.net',
  'exoclick.com', 'exosrv.com', 'exdynsrv.com', 'trafficjunky.com', 'trafficjunky.net', 'trafficstars.com',
  'tsyndicate.com', 'juicyads.com', 'popads.net', 'popcash.net', 'propellerads.com', 'adsterra.com', 'adsterratech.com',
  'hilltopads.net', 'clickadu.com', 'adcash.com', 'ero-advertising.com', 'plugrush.com', 'trafficfactory.biz',
  'realsrv.com', 'magsrv.com', 'adspyglass.com', 'a-ads.com', 'adskeeper.com', 'mgid.com', 'revcontent.com',
  'bidvertiser.com', 'zeropark.com', 'onclickads.net', 'onclkds.com', 'admaven.com', 'ad-maven.com', 'richpush.co',
  'pushground.com', 'twinred.com', 'tubecorporate.com', 'crakrevenue.com', 'awempire.com', 'livejasmin.com',
  'stripchat.com', 'chaturbate.com', 'bongacams.com', 'stripcash.com', 'adtng.com', 'syndication.exosrv.com',
];

// Paths and file names that are banners, ad slots or tracking pixels.
const AD_PATH = /(^|[\/_.-])(ads?|adv|advert|adverts|advertis\w*|banners?|sponsor\w*|promo|promos|affiliates?|popunder|popup|interstitial|preroll|pre-roll|vast|vpaid|adserver|adframe|adimg|ad[-_]?banner|ad[-_]?slot|tracking|pixel|beacon|1x1|casino|bet\d*|gamble)([\/_.?=-]|$)/i;

function hostIsAd(host) {
  host = String(host || '').toLowerCase().replace(/^www\./, '');
  return AD_HOSTS.some((d) => host === d || host.endsWith('.' + d));
}

function isAd(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (hostIsAd(u.hostname)) return true;
  let p = u.pathname;
  try { p = decodeURIComponent(p); } catch {}
  return AD_PATH.test(p) || /[?&](utm_source|utm_campaign|aff(iliate)?_?id|clickid|zoneid|campaignid)=/i.test(u.search);
}

module.exports = { isAd, hostIsAd, AD_HOSTS, AD_PATH };
