import { randomInt } from "node:crypto";

// No look-alike characters (0 O o 1 l I), so a temporary password can be read out or copied by hand.
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 20;

/** A random temporary password: 20 characters of a 56-symbol alphabet, about 116 bits. */
export function generateTemporaryPassword(): string {
  let password = "";
  for (let i = 0; i < LENGTH; i++) password += ALPHABET[randomInt(ALPHABET.length)];
  return password;
}