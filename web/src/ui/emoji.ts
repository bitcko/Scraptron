/**
 * The emoji the avatar picker offers, by group, each with words to search by (English, lower case). A short
 * list chosen for avatars, not every emoji: the picker also takes any other one typed in.
 */
export interface EmojiGroup { id: 'faces' | 'jobs' | 'animals' | 'nature' | 'food' | 'things' | 'symbols'; items: readonly (readonly [string, string])[] }

export const EMOJI: readonly EmojiGroup[] = [
  { id: 'faces', items: [
    ['😀', 'grin smile happy'], ['😎', 'cool sunglasses'], ['🤓', 'nerd glasses geek'], ['🧐', 'monocle inspect review'], ['🤔', 'thinking think'], ['😇', 'angel halo'],
    ['🥳', 'party celebrate'], ['😴', 'sleep tired'], ['🤠', 'cowboy hat'], ['🥷', 'ninja stealth'], ['🤖', 'robot bot'], ['👽', 'alien'],
    ['👾', 'space invader game'], ['👻', 'ghost'], ['💀', 'skull'], ['🎃', 'pumpkin halloween'], ['😈', 'devil'], ['🫡', 'salute'],
  ] },
  { id: 'jobs', items: [
    ['🧑‍💻', 'developer coder programmer technologist'], ['👩‍💻', 'developer coder woman'], ['👨‍💻', 'developer coder man'], ['🧑‍🔬', 'scientist research'], ['🧑‍🎨', 'artist designer'], ['🧑‍🏫', 'teacher'],
    ['🧑‍🔧', 'mechanic engineer fix'], ['🧑‍🚀', 'astronaut space'], ['🧑‍⚖️', 'judge law'], ['🕵️', 'detective spy security'], ['🧑‍✈️', 'pilot'], ['🧑‍🍳', 'cook chef'],
    ['🦸', 'superhero hero'], ['🧙', 'wizard mage'], ['🧑‍💼', 'office worker manager business'], ['👷', 'construction builder'], ['💂', 'guard'], ['🧑‍🚒', 'firefighter'],
  ] },
  { id: 'animals', items: [
    ['🦊', 'fox'], ['🐱', 'cat'], ['🐶', 'dog'], ['🐼', 'panda'], ['🦉', 'owl wise'], ['🐙', 'octopus'],
    ['🦄', 'unicorn'], ['🐝', 'bee busy'], ['🦁', 'lion'], ['🐯', 'tiger'], ['🐸', 'frog'], ['🐧', 'penguin linux'],
    ['🦀', 'crab rust'], ['🐍', 'snake python'], ['🐳', 'whale docker'], ['🦖', 'dinosaur t-rex'], ['🐢', 'turtle slow'], ['🦅', 'eagle'],
  ] },
  { id: 'nature', items: [
    ['🌵', 'cactus'], ['🌲', 'tree pine'], ['🌻', 'sunflower'], ['🍀', 'clover luck'], ['🌙', 'moon night'], ['⭐', 'star'],
    ['☀️', 'sun'], ['⚡', 'lightning bolt fast'], ['🔥', 'fire hot'], ['❄️', 'snow cold'], ['🌊', 'wave ocean'], ['🌈', 'rainbow'],
  ] },
  { id: 'food', items: [
    ['☕', 'coffee'], ['🍕', 'pizza'], ['🍩', 'donut'], ['🍪', 'cookie'], ['🍎', 'apple'], ['🥑', 'avocado'],
    ['🌮', 'taco'], ['🍔', 'burger'], ['🧁', 'cupcake'], ['🍣', 'sushi'], ['🍋', 'lemon'], ['🍉', 'watermelon'],
  ] },
  { id: 'things', items: [
    ['🚀', 'rocket launch ship'], ['🛸', 'ufo flying saucer'], ['🛰️', 'satellite'], ['💡', 'idea bulb'], ['🔧', 'wrench tool'], ['🔨', 'hammer build'],
    ['⚙️', 'gear settings'], ['🧪', 'test tube lab'], ['🔬', 'microscope'], ['🔭', 'telescope'], ['📐', 'ruler design'], ['🧭', 'compass'],
    ['📊', 'chart data'], ['📝', 'memo write notes'], ['📦', 'package box'], ['🔒', 'lock security'], ['🛡️', 'shield security'], ['🎯', 'target goal'],
    ['🎨', 'palette art'], ['🎮', 'game controller'], ['🎧', 'headphones music'], ['📷', 'camera'], ['🧩', 'puzzle'], ['🗝️', 'key'],
  ] },
  { id: 'symbols', items: [
    ['✨', 'sparkles'], ['💎', 'gem diamond'], ['🧠', 'brain smart'], ['👁️', 'eye watch'], ['❤️', 'heart love'], ['💜', 'purple heart'],
    ['💚', 'green heart'], ['💙', 'blue heart'], ['✅', 'check done'], ['♾️', 'infinity'], ['🔮', 'crystal ball'], ['🏆', 'trophy win'],
  ] },
]

/** The emoji whose words (or the emoji itself) match `query`. */
export function searchEmoji(query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return EMOJI.flatMap((g) => g.items).filter(([e, words]) => e === q || words.split(' ').some((w) => w.startsWith(q))).map(([e]) => e)
}
