(() => {
  "use strict";

  const fields = Object.freeze([
    "Lächeln",
    "Geschichte aus der Vergangenheit",
    "Vierte Reihe besuchen",
    "„Was macht ihr da hinten?“",
    "Lautes Lachen",
    "Leerer Slide",
    "„Anwesenheitspflicht“",
    "„Das brauchen wir nicht“",
    "Nick macht sein Lachen nach",
    "„Schlechte Luft“",
    "„Conti“",
    "Wird aus dem Unterricht geholt",
    "Nächster Slide mit Lösungen",
    "„Passt ihr auf?“",
    "Villager-Geräusche aus der 4. Reihe",
    "Wird von einem Flieger unterbrochen",
  ]);

  const lines = [
    [0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15],
    [0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15],
    [0, 5, 10, 15], [3, 6, 9, 12],
  ];

  function shuffle(previous) {
    const card = fields.map((_, index) => index);
    const random = new Uint32Array(1);
    do {
      for (let index = card.length - 1; index > 0; index--) {
        crypto.getRandomValues(random);
        const selected = Math.floor(random[0] / 2 ** 32 * (index + 1));
        [card[index], card[selected]] = [card[selected], card[index]];
      }
    } while (previous && card.every((field, index) => field === previous[index]));
    return card;
  }

  function winningLine(marks) {
    return lines.find(line => line.every(position => marks.includes(position))) ?? [];
  }

  window.BingoGame = Object.freeze({ fields, shuffle, winningLine });
})();
