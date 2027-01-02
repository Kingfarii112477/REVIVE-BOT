# Performance report

How: Chromium with a screen of 393 × 852, processor four times slower, 1.6 Mbit/s and 150 ms delay. One load with an empty cache. The live site compresses its files; the local copy does not, so the two can only be compared by the compressed sizes below.

## Before (2 January 2027)
| Page | First picture | Largest picture | Shoes visible | Layout shift |
|---|---|---|---|---|
| Live, home | 1.1 s | 1.6 s | 2.0 s | 0.020 |
| Live, all shoes | 1.0 s | 1.9 s | 1.6 s | 0.000 |
| Branch (local, uncompressed), home | 1.9 s | 2.9 s | 4.0 s | 0.003 |
| Branch (local, uncompressed), all shoes | 1.7 s | 2.5 s | 2.2 s | 0.000 |
| Branch (local, uncompressed), product | 1.7 s | 3.8 s | 2.3 s | 0.000 |

On the home page the 3D shoe keeps the processor busy for about 4 s in this test. The test computer has no graphics chip, so a phone does better; how much better was not measured.

## Compressed size of the shop's own files
| | kB |
|---|---|
| Scripts of the first page | 38.5 |
| Styles | 9.5 (+2.5 for the later pages) |
| `smart.js`, loaded when needed | 9.3 |
