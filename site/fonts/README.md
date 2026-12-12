The home page uses a variable-weight subset of [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) under the [SIL Open Font License](./OFL.txt). Only the CJK characters used on the home page are included. Latin and other glyphs use the platform font stack.

When the Chinese copy changes, rebuild the subset from `NotoSansSC[wght].ttf` using fontTools with Brotli support. Collect code points at or above U+3000 in `site/index.html` and `site/app.js`, subset them and narrow the weight axis to 350–700. Save as `foreshadow-sc.woff2` alongside this license.
