/** The categories of Open Trivia DB, by its numbers, and those on to begin with. */

export const TRIVIA_CATEGORIES: { id: number; name: string }[] = [
  { id: 9, name: "General Knowledge" },
  { id: 17, name: "Science & Nature" },
  { id: 22, name: "Geography" },
  { id: 27, name: "Animals" },
  { id: 23, name: "History" },
  { id: 21, name: "Sports" },
  { id: 10, name: "Books" },
  { id: 11, name: "Film" },
  { id: 12, name: "Music" },
  { id: 13, name: "Musicals & Theatres" },
  { id: 14, name: "Television" },
  { id: 15, name: "Video Games" },
  { id: 16, name: "Board Games" },
  { id: 18, name: "Computers" },
  { id: 19, name: "Mathematics" },
  { id: 20, name: "Mythology" },
  { id: 24, name: "Politics" },
  { id: 25, name: "Art" },
  { id: 26, name: "Celebrities" },
  { id: 28, name: "Vehicles" },
  { id: 29, name: "Comics" },
  { id: 30, name: "Gadgets" },
  { id: 31, name: "Japanese Anime & Manga" },
  { id: 32, name: "Cartoon & Animations" },
];

export const DEFAULT_TRIVIA_CATEGORIES = [9, 17, 22, 27, 23, 21];

export const categoryName = (id: number) =>
  TRIVIA_CATEGORIES.find((category) => category.id === id)?.name ?? `Category ${id}`;
