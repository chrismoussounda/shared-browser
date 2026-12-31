import type { Done } from "../browser/space.ts";

type Sentences = Record<string, (detail: string) => string>;

const element = (known: (name: string) => string, unknown: string) => (name: string) => (name ? known(name) : unknown);

const en: Sentences = {
  open: (path) => `Opens ${path}`,
  click: element((name) => `Clicks “${name}”`, "Clicks an element"),
  hover: element((name) => `Points at “${name}”`, "Points at an element"),
  fill: element((name) => `Fills in “${name}”`, "Fills in a field"),
  type: element((name) => `Types in “${name}”`, "Types in a field"),
  upload: element((name) => `Adds a file to “${name}”`, "Adds a file"),
  press: element((key) => `Presses ${key}`, "Presses a key"),
  wait_text: () => "Waits for a text",
  scroll: () => "Scrolls the page",
  back: () => "Goes back",
  tab: () => "Changes tab",
  close_tab: () => "Closes a tab",
  size: (size) => `Sets the page to ${size}`,
  read: () => "Reads the page",
  screenshot: () => "Takes a picture",
  tour: (count) => `Takes pictures of ${count} page${count === "1" ? "" : "s"}`,
  evaluate: () => "Runs a script in the page",
};

const fr: Sentences = {
  open: (path) => `Ouvre ${path}`,
  click: element((name) => `Clique sur «\u00a0${name}\u00a0»`, "Clique sur un élément"),
  hover: element((name) => `Survole «\u00a0${name}\u00a0»`, "Survole un élément"),
  fill: element((name) => `Remplit «\u00a0${name}\u00a0»`, "Remplit un champ"),
  type: element((name) => `Écrit dans «\u00a0${name}\u00a0»`, "Écrit dans un champ"),
  upload: element((name) => `Ajoute un fichier à «\u00a0${name}\u00a0»`, "Ajoute un fichier"),
  press: element((key) => `Appuie sur ${key}`, "Appuie sur une touche"),
  wait_text: () => "Attend un texte",
  scroll: () => "Fait défiler la page",
  back: () => "Revient en arrière",
  tab: () => "Change d’onglet",
  close_tab: () => "Ferme un onglet",
  size: (size) => `Met la page en ${size}`,
  read: () => "Lit la page",
  screenshot: () => "Prend une image",
  tour: (count) => `Prend ${count} page${count === "1" ? "" : "s"} en images`,
  evaluate: () => "Lance un script dans la page",
};

export const stepText = (step: Done, lang: string): string => (lang === "fr" ? fr : en)[step.do](step.detail ?? "");
