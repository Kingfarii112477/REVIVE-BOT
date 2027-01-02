// Shoe sizes: [US, UK, EUR], from the owner's size chart. The centimetre size printed on shoe labels is US + 18 for men and
// US + 17 for women (Nike's charts: men US 10 = 28 cm, women US 8 = 25 cm). Used by the shop and by the server.
export const WOMEN = [
  [5, 3, 35], [5.5, 3.5, 35.5], [6, 4, 36], [6.5, 4.5, 37], [7, 5, 37.5], [7.5, 5.5, 38], [8, 6, 38.5], [8.5, 6.5, 39], [9, 7, 40],
  [9.5, 7.5, 40.5], [10, 8, 41], [10.5, 8.5, 42], [11, 9, 42.5],
];
// 12.5 is not in the owner's chart: it is the step between its rows for 12 and 13.
export const MEN = [
  [6, 5.5, 39], [6.5, 6, 39.5], [7, 6.5, 40], [7.5, 7, 40.5], [8, 7.5, 41], [8.5, 8, 42], [9, 8.5, 42.5], [9.5, 9, 43], [10, 9.5, 44],
  [10.5, 10, 44.5], [11, 10.5, 45], [11.5, 11, 45.5], [12, 11.5, 46], [12.5, 12, 46.5], [13, 12.5, 47],
];
export const CM = { women: 17, men: 18 };
