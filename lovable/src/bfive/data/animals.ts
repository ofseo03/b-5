import type { Animal, AnimalId } from '../types';

export const ANIMALS: Animal[] = [
  { id: 'cat', emoji: '🐱', name: '고양이', color: '#ffe3c2' },
  { id: 'dog', emoji: '🐶', name: '강아지', color: '#ffeab0' },
  { id: 'rabbit', emoji: '🐰', name: '토끼', color: '#ffd9e6' },
  { id: 'fox', emoji: '🦊', name: '여우', color: '#ffd3b5' },
  { id: 'bear', emoji: '🐻', name: '곰', color: '#e9d8c8' },
  { id: 'penguin', emoji: '🐧', name: '펭귄', color: '#d6ecff' },
  { id: 'hamster', emoji: '🐹', name: '햄스터', color: '#fff0c9' },
  { id: 'otter', emoji: '🦦', name: '수달', color: '#dff3e4' },
];

export function getAnimal(id: AnimalId | null | undefined): Animal {
  return ANIMALS.find((a) => a.id === id) ?? ANIMALS[0]!;
}
