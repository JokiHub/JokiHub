export interface Game {
  id: string
  name: string
  short: string
  category: string
  image: string
  color: string
  emblem: string
}

export const games: Game[]
export const categories: string[]
export const otherCategories: string[]
