#!/usr/bin/env node
/* The names android-build.json is allowed to carry each fact under, in one place.
 *
 * Why this file exists: the Android cut (aethon-desktop's orion-android.yml) writes "built_at" and "release_tag";
 * orion-web's readers asked for "date"/"built" and "release"/"tag". The file carried both facts and the live page
 * published release null and date null - a complete file read as an empty one. Each reader then grew its own list
 * of accepted spellings, which is the same bug with a slower fuse: a third spelling would have to be found twice.
 *
 * So the names live here, both readers import them, and a test proves a file written in either spelling reads
 * identically. Adding a spelling is one line in this file.
 *
 * usage: import { readAndroidFields, ANDROID_KEYS } from './android-fields.mjs';
 */
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');

export const ANDROID_KEYS = {
  version: ['version'],
  build: ['build', 'buildId'],
  date: ['date', 'built', 'built_at'],
  release: ['release', 'tag', 'release_tag'],
};

/* First non-empty string among the accepted names for each fact. Missing is '', never a guess. */
export function readAndroidFields(obj) {
  const pick = (names) => {
    for (const n of names) { const v = str(obj && obj[n]); if (v) return v; }
    return '';
  };
  return {
    version: pick(ANDROID_KEYS.version),
    build: pick(ANDROID_KEYS.build),
    date: pick(ANDROID_KEYS.date),
    release: pick(ANDROID_KEYS.release),
  };
}
