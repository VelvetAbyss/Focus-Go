import type { BookCreateInput, BookUpdateInput } from '@focus-go/core'
import { dbService } from '../services/dbService'

// Reads must include changes made outside the card, including sync and restore.
export const booksRepo = {
  list: () => dbService.books.list(),
  create: (data: BookCreateInput) => dbService.books.create(data),
  update: (id: string, patch: BookUpdateInput) => dbService.books.update(id, patch),
  remove: (id: string) => dbService.books.remove(id),
}
