# Local Chinese fonts

The website and desktop app include different variable-weight subsets of [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 2.004 under the [SIL Open Font License](./OFL.txt). Other characters use platform fallbacks.

To refresh both assets after changing Chinese interface text, install fontTools and Brotli. Run the following at the repository root with the upstream variable font on disk.

```sh
python scripts/fonts.py --source "/path/to/NotoSansSC[wght].ttf"
python scripts/fonts.py --check
```

The script reads the text of the local site, desktop interface and desktop messages. It limits the variable weight axis to 350–700 and writes a separate WOFF2 file for each surface next to its license. Avoid committing a copy of the complete source font.
