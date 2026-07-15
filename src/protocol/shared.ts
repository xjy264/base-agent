import { z } from 'zod';

export const NonEmptyStringSchema = z.string().trim().min(1);

export function boundProtocolMessage(message: string): string {
  const trimmed = message.trim();
  const maxLength = 500;
  if (trimmed.length <= maxLength) {
    return trimmed.length > 0 ? trimmed : 'Unknown dispatch error.';
  }
  return `${trimmed.slice(0, maxLength)}…`;
}

export function addUnique(values: string[], value: string): string[] {
  return values.includes(value) ? values : [...values, value];
}

export function removeValue(values: string[], value: string): string[] {
  return values.filter((existing) => existing !== value);
}

export function orderedUnique(values: string[]): string[] {
  return values.filter(
    (value, index, allValues) => allValues.indexOf(value) === index,
  );
}
