-- FM8 to FS1R, by Wouter van Nifterick
CREATE TABLE IF NOT EXISTS totals (
  day TEXT NOT NULL,
  what TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  times INTEGER NOT NULL DEFAULT 0,
  presets INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, what, source)
) WITHOUT ROWID;
