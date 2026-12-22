/*
  Elenco delle consegne mostrate nel sito (index.html).

  Per aggiungere una consegna basta copiare un blocco qui sotto e cambiare i campi:
  il sito crea da solo la card, il pulsante «Consegna Cn» e la scheda nel visualizzatore.
  I percorsi sono relativi alla cartella principale del repository.

    id             "C2", "C3"…: compare nel pulsante e nell'indirizzo (index.html#C2)
    titolo         il tema della consegna
    periodo        facoltativo, per esempio "Novembre 2026"
    descrizione    una o due frasi
    presentazione  facoltativo: il file HTML della presentazione, si apre dentro il sito
    pdf            facoltativo: la versione PDF della presentazione
    materiali      facoltativo: altri file o cartelle, ognuno con etichetta e href
                   (si aprono in una nuova scheda)
*/
const REPO = "https://github.com/viganogabriele/progetto-fhci/tree/main/";
const REPO_FILE = "https://github.com/viganogabriele/progetto-fhci/blob/main/";

window.CONSEGNE = [
  {
    id: "C0",
    titolo: "Gruppo e tema",
    descrizione: "La formazione del gruppo, le due proposte di tema e la conferma di quello scelto: il consenso online.",
    materiali: [
      { etichetta: "Gruppo e proposte di tema", href: REPO_FILE + "C0/hw-0.md" },
      { etichetta: "Conferma del tema", href: REPO_FILE + "C0/hw-0.1.md" },
    ],
  },
  {
    id: "C1",
    titolo: "Needfinding",
    periodo: "Ottobre 2026",
    descrizione: "Un survey con 157 risposte, le interviste a nove utenti e a un esperto, e i bisogni che ne sono emersi.",
    presentazione: "C1/presentazione/presentazione_animata.html",
    pdf: "C1/presentazione/presentazione.pdf",
    materiali: [
      { etichetta: "Survey", href: REPO + "C1/extras/survey" },
      { etichetta: "Interviste", href: REPO + "C1/extras/interviste" },
      { etichetta: "Script delle interviste", href: REPO + "C1/extras/script_interviste" },
      { etichetta: "Consenso informato", href: "C1/extras/consenso/consenso-informato.pdf" },
    ],
  },
  {
    id: "C2",
    titolo: "Raffinamento e focus",
    periodo: "Ottobre 2026",
    descrizione: "Un focus group per approfondire la prima ricerca, i bisogni su cui lavorare, personas e scenari, e la soluzione scelta: MyChoice.",
    presentazione: "C2/presentazione/presentazione_animata.html",
    pdf: "C2/presentazione/presentazione.pdf",
    materiali: [
      { etichetta: "Focus group", href: "C2/extras/focus_group/FocusGroup.pdf" },
      { etichetta: "Script del focus group", href: "C2/extras/script_focus_group/script-focus-group.pdf" },
      { etichetta: "Consenso informato", href: "C2/extras/consenso/consenso-informato.pdf" },
    ],
  },
  {
    id: "C3",
    titolo: "Task, storyboard e prototipi",
    periodo: "Novembre 2026",
    descrizione: "Tre task con le loro analisi, uno storyboard su Marta e due prototipi in Figma, sul computer e sul telefono: sito web con estensione del browser e agente conversazionale. Alla fine, la scelta del prototipo.",
    presentazione: "C3/presentazione/presentazione_animata.html",
    pdf: "C3/presentazione/presentazione.pdf",
    materiali: [
      { etichetta: "Prototipi su Figma", href: "https://www.figma.com/design/20mqBlkaPGHdbXSKxe7fkz/brAInc-%E2%80%94-Brand-Identity---Design-System?node-id=24-5772&t=DITwT46budqAUNsE-1" },
      { etichetta: "Storyboard", href: "C3/extras/storyboard/storyboard.pdf" },
    ],
  },
  {
    id: "C4",
    titolo: "Raffinamento del prototipo",
    periodo: "Dicembre 2026",
    descrizione: "Il prototipo di MyChoice su Figma, sul computer e sul telefono, le scelte di design e il documento per i valutatori esterni.",
    materiali: [
      { etichetta: "Scelte di design", href: "C4/documenti/scelte-di-design.pdf" },
      { etichetta: "Documento per i valutatori", href: "C4/documenti/guida-valutatori.pdf" },
      { etichetta: "Prototipo su Figma", href: "https://www.figma.com/design/Ej4TpT97PeEydIZ2jHoT1f/brAInc-C4?node-id=2003-219" },
      { etichetta: "Modulo per le segnalazioni", href: "C4/modulo-segnalazioni.docx" },
    ],
  },
  {
    id: "C5",
    titolo: "Valutazione euristica",
    periodo: "Dicembre 2026",
    descrizione: "La valutazione euristica di StudIA, il prototipo del gruppo FEMP: l'elenco condiviso delle violazioni, le impressioni generali e le raccomandazioni.",
    materiali: [
      { etichetta: "Valutazione di gruppo", href: "C5/valutazione-condivisa.pdf" },
    ],
  },
];

/* Mostra in fondo una card tratteggiata per la consegna successiva, finché non viene aggiunta. */
window.MOSTRA_PROSSIMA = true;
