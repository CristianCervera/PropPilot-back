/**
 * Escapes the LIKE/ILIKE wildcards (`%`, `_`) and the escape character itself,
 * so user input is matched literally. Postgres uses `\` as the default escape.
 */
export const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `%value%` with the user's text matched literally. */
export const containsPattern = (value: string) => `%${escapeLike(value)}%`;
