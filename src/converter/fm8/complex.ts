// FM8 to FS1R, by Wouter van Nifterick
/** A gain and a phase as one number, as the effects' filters use them. */
export interface Complex {
  re: number;
  im: number;
}

export const times = (a: Complex, b: Complex): Complex => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
export const over = (a: Complex, b: Complex): Complex => {
  const m = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / m, im: (a.im * b.re - a.re * b.im) / m };
};
