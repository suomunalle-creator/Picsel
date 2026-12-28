// Places to get lost in: six squares on the board, chosen at random once. Violet and unnamed.
const N = 240;
const at = (col, row) => row * N + col;
export const LOST = [
  { key: "lost-found", cell: at(129, 73), name: "Löytötavaratoimisto" },
  { key: "lost-mirror", cell: at(101, 55), name: "Peilisali" },
  { key: "lost-dark", cell: at(191, 119), name: "Pimeä huone" },
  { key: "lost-wrong", cell: at(92, 67), name: "Väärä huoneesi" },
  { key: "lost-radio", cell: at(117, 200), name: "Radiohuone" },
  { key: "lost-wait", cell: at(214, 72), name: "Odotushuone" },
];
export const lostPlace = (key) => LOST.find((p) => p.key === key) || null;
