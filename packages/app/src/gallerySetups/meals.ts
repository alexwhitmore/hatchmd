import { F, inFolder } from './shared.ts'

/** On a recipe: the days it's planned for */
const plannedBlock = `${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("recipe")
properties:
  note.date:
    displayName: Date
  note.meal:
    displayName: Meal
views:
  - type: table
    name: Planned for
    order:
      - date
      - meal
    sort:
      - property: date
        direction: DESC
${F}`

const recipe = (o: { meal: string; minutes: number; serves: number; tags: string; rating: number | null }, body: string) => `---
course: ${o.meal}
minutes: ${o.minutes}
serves: ${o.serves}
tags: [${o.tags}]
${o.rating === null ? 'rating:' : `rating: ${o.rating}`}
---
${body}
## Planned for

${plannedBlock}
`

const meal = (day: number, slot: string, dish: string) => `---
date: {{day:${day}}}
meal: ${slot}
recipe: "[[${dish}]]"
---
`

// Meal planner: a recipe box, a week of meals on a calendar, and the shopping list for it
export const MEALS: Record<string, string> = {
  'Start here.md': `# Meal planner

Decide the week's meals once, shop once, and stop asking "what's for dinner" at six o'clock.

${F}steps
step: Keep your recipes
Save each dish you like in [[Recipe box.base|the recipe box]], with how long it takes and how many it feeds.

step: Plan the week
In [[Meal plan.base|the meal plan]] calendar, press + on a day, pick the meal and link the recipe.

step: Shop
Write the week's [[Shopping list]] from the recipes you planned, sorted by where things are in the shop, then tick them off as you go.
${F}

## Coming up

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/Meals")
    - date >= today()
properties:
  note.date:
    displayName: Date
  note.meal:
    displayName: Meal
  note.recipe:
    displayName: Recipe
views:
  - type: table
    name: Meals
    order:
      - date
      - meal
      - recipe
    sort:
      - property: date
        direction: ASC
${F}

## Quick dinners

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/Recipes")
    - course == "Dinner"
    - minutes <= 30
properties:
  note.minutes:
    displayName: Minutes
  note.serves:
    displayName: Serves
views:
  - type: table
    name: Thirty minutes or less
    order:
      - file.name
      - minutes
      - serves
    sort:
      - property: minutes
        direction: ASC
${F}
`,
  'Recipes/Lemon chicken traybake.md': recipe(
    { meal: 'Dinner', minutes: 50, serves: 4, tags: 'chicken, oven', rating: 5 },
    `# Lemon chicken traybake

## Ingredients

- 8 chicken thighs
- 800 g small potatoes, halved
- 2 lemons
- 1 head of garlic
- Olive oil, salt, thyme

## Method

1. Heat the oven to 200°C.
2. Toss everything in a big tray with oil, salt and the lemon juice. Tuck the squeezed lemon halves in too.
3. Roast for 45 minutes, turning the potatoes once, until the skin is crisp.
`,
  ),
  'Recipes/Red lentil soup.md': recipe(
    { meal: 'Lunch', minutes: 35, serves: 4, tags: 'vegetarian, freezes well', rating: 4 },
    `# Red lentil soup

## Ingredients

- 250 g red lentils
- 1 onion, 2 carrots
- 1 tin of chopped tomatoes
- 1.2 l stock
- Cumin, smoked paprika, a squeeze of lemon

## Method

1. Soften the onion and carrots in oil for 8 minutes. Add the spices.
2. Add the lentils, tomatoes and stock. Simmer for 20 minutes.
3. Blend half of it, stir back together and finish with lemon.
`,
  ),
  'Recipes/Fried rice.md': recipe(
    { meal: 'Dinner', minutes: 15, serves: 2, tags: 'quick, leftovers', rating: 4 },
    `# Fried rice

Best with rice cooked the day before.

## Ingredients

- 2 bowls of cold cooked rice
- 2 eggs
- A handful of frozen peas
- 3 spring onions
- Soy sauce, sesame oil

## Method

1. Scramble the eggs in a hot pan and set aside.
2. Fry the rice and peas for 5 minutes until hot.
3. Add soy, sesame oil, the eggs and spring onions.
`,
  ),
  'Recipes/Overnight oats.md': recipe(
    { meal: 'Breakfast', minutes: 5, serves: 1, tags: 'quick, no cooking', rating: 3 },
    `# Overnight oats

## Ingredients

- 50 g oats
- 150 ml milk
- A spoon of yogurt
- Berries or a grated apple

## Method

1. Stir it all together in a jar.
2. Leave it in the fridge overnight.
`,
  ),
  'Recipes/Black bean tacos.md': recipe(
    { meal: 'Dinner', minutes: 20, serves: 3, tags: 'vegetarian, quick', rating: 5 },
    `# Black bean tacos

## Ingredients

- 2 tins of black beans
- 8 small tortillas
- 1 avocado, 1 lime
- Red onion, coriander, hot sauce
- Cumin and garlic

## Method

1. Warm the beans with cumin and garlic, mashing a few.
2. Pickle the sliced onion in the lime juice for 10 minutes.
3. Fill the warm tortillas and top with avocado, onion and coriander.
`,
  ),
  'Recipes/Tomato pasta bake.md': recipe(
    { meal: 'Dinner', minutes: 40, serves: 4, tags: 'oven, freezes well', rating: null },
    `# Tomato pasta bake

Haven't made it yet. From a friend.

## Ingredients

- 400 g pasta
- 2 tins of tomatoes
- 1 ball of mozzarella
- Garlic, basil

## Method

1. Make a quick sauce with the tomatoes and garlic.
2. Stir in half-cooked pasta, top with mozzarella and bake for 20 minutes.
`,
  ),
  'Meals/Lemon chicken.md': meal(-1, 'Dinner', 'Lemon chicken traybake'),
  'Meals/Lentil soup.md': meal(0, 'Lunch', 'Red lentil soup'),
  'Meals/Bean tacos.md': meal(0, 'Dinner', 'Black bean tacos'),
  'Meals/Egg fried rice.md': meal(1, 'Dinner', 'Fried rice'),
  'Meals/Soup leftovers.md': meal(2, 'Lunch', 'Red lentil soup'),
  'Meals/Pasta bake.md': meal(2, 'Dinner', 'Tomato pasta bake'),
  'Meals/Oats and berries.md': meal(4, 'Breakfast', 'Overnight oats'),
  'Meals/Chicken traybake.md': meal(5, 'Dinner', 'Lemon chicken traybake'),
  'Shopping list.md': `# Shopping list

Everything for this week's meals, by aisle.

${F}columns
column:
**Fruit and veg**

- [x] 2 lemons
- [x] Garlic
- [ ] 800 g small potatoes
- [ ] Onion, carrots
- [ ] Avocado, lime
- [ ] Spring onions
- [ ] Berries

column:
**Cupboard**

- [x] Red lentils
- [ ] Black beans, 2 tins
- [ ] Chopped tomatoes, 3 tins
- [ ] Tortillas
- [ ] Pasta

column:
**Fridge and freezer**

- [ ] 8 chicken thighs
- [ ] Eggs
- [ ] Mozzarella
- [ ] Yogurt
- [ ] Frozen peas
${F}
`,
  'Recipe box.base': `${inFolder('Recipes')}formulas:
  planned: file.backlinks.length
properties:
  note.course:
    displayName: Course
  note.minutes:
    displayName: Minutes
  note.serves:
    displayName: Serves
  note.tags:
    displayName: Tags
  note.rating:
    displayName: Rating
  formula.planned:
    displayName: Times planned
views:
  - type: cards
    name: Recipe box
    template: "{{template:Recipe.md}}"
    order:
      - file.name
      - course
      - minutes
      - rating
  - type: table
    name: Quickest first
    template: "{{template:Recipe.md}}"
    order:
      - file.name
      - course
      - minutes
      - serves
      - rating
    sort:
      - property: minutes
        direction: ASC
  - type: board
    name: By meal
    template: "{{template:Recipe.md}}"
    groupBy:
      property: course
      direction: ASC
      order: [Breakfast, Lunch, Dinner]
    order:
      - file.name
      - minutes
      - formula.planned
`,
  'Meal plan.base': `${inFolder('Meals')}properties:
  note.date:
    displayName: Date
  note.meal:
    displayName: Meal
  note.recipe:
    displayName: Recipe
views:
  - type: calendar
    name: Calendar
    template: "{{template:Meal.md}}"
    date: date
  - type: table
    name: List
    template: "{{template:Meal.md}}"
    order:
      - file.name
      - date
      - meal
      - recipe
    sort:
      - property: date
        direction: ASC
  - type: chart
    name: Most planned
    chart: hbar
    x: recipe
    aggregate: count
    title: Times each recipe is planned
`,
  '@templates/Recipe.md': `---
course: Dinner
minutes:
serves: 2
tags: []
rating:
---
# {{title}}

## Ingredients

-

## Method

1.

## Planned for

${plannedBlock}
`,
  '@templates/Meal.md': `---
date: {{date}}
meal: Dinner
recipe: ""
---
`,
}
