/**
 * Setups for the template gallery: whole ways of working, each a folder of
 * notes, collections and templates that work together. They follow the
 * systems people use most in other notes apps (a PARA second brain, a
 * Zettelkasten, a journal, a student planner, goals with focus sessions),
 * made only from Hatch's own collections, components and templates. The text
 * is our own.
 *
 * Paths starting with `@templates/` go in the vault's templates folder, the
 * rest in a new folder named after the setup (see ../gallery.ts). Notes find each
 * other by name, so the setup keeps working whatever its folder is called.
 */

export const F = '```'

/** A collection over one folder of the setup. `{{folder}}` and `{{template:...}}` are filled in when it's added */
export const inFolder = (sub: string) => `filters:\n  and:\n    - file.inFolder("{{folder}}/${sub}")\n    - file.ext == "md"\n`
