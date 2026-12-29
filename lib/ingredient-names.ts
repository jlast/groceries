// Only replace known food plurals. Words such as linzen, rijst and kruiden are
// ordinarily used as collective names, and compound product names stay intact.
const singularForms: Record<string, string> = {
  aardappelen: "aardappel", aardappels: "aardappel", krieltjes: "krieltje",
  appels: "appel", bananen: "banaan", peren: "peer", druiven: "druif",
  aardbeien: "aardbei", frambozen: "framboos", mandarijnen: "mandarijn", sinaasappels: "sinaasappel",
  sinaasappelen: "sinaasappel", citroenen: "citroen", limoenen: "limoen",
  "avocado's": "avocado", "kiwi's": "kiwi", "mango's": "mango",
  uien: "ui", uitjes: "uitje", lenteuitjes: "lente-uitje", sjalotten: "sjalot",
  wortelen: "wortel", wortels: "wortel", winterpenen: "winterpeen",
  tomaten: "tomaat", tomaatjes: "tomaatje", cherrytomaten: "cherrytomaat",
  snoeptomaten: "snoeptomaat", snacktomaten: "snacktomaat", kerstomaten: "kerstomaat",
  "paprika's": "paprika", "chilipepers": "chilipeper", pepers: "peper",
  komkommers: "komkommer", courgettes: "courgette", aubergines: "aubergine",
  champignons: "champignon", paddenstoelen: "paddenstoel", radijsjes: "radijsje",
  spruiten: "spruit", bietjes: "bietje", bloemkolen: "bloemkool",
  bonen: "boon", sperziebonen: "sperzieboon", kikkererwten: "kikkererwt", erwten: "erwt",
  eieren: "ei", tenen: "teen", teentjes: "teentje", blaadjes: "blaadje", laurierblaadjes: "laurierblad",
  kipfilets: "kipfilet", worsten: "worst", gehaktballen: "gehaktbal", spekjes: "spekje",
  broodjes: "broodje", wraps: "wrap", "tortilla's": "tortilla",
  pannenkoeken: "pannenkoek", beschuiten: "beschuit",
};

export function singularIngredientName(name: string) {
  return name.replace(/\p{L}+(?:['’]s)?/gu, word => {
    const key = word.toLocaleLowerCase("nl-NL").replaceAll("’", "'");
    if (!Object.hasOwn(singularForms, key)) return word;
    const singular = singularForms[key];
    return /^\p{Lu}/u.test(word) ? singular[0].toLocaleUpperCase("nl-NL") + singular.slice(1) : singular;
  });
}

export function ingredientNameKey(name: string) {
  return singularIngredientName(name).trim().replace(/\s+/g, " ").toLocaleLowerCase("nl-NL");
}
