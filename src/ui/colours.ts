// FM8 to FS1R, by Wouter van Nifterick

/** The colour of FM8's operator, wherever it is drawn. */
export const colourOf = (letter: string | null | undefined): string => (letter && "ABCDEFXZ".includes(letter) ? `var(--op${"ABCDEFXZ".indexOf(letter) + 1})` : "#66767a");
