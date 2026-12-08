import { F, inFolder } from './shared.ts'

/** A trip's bookings, listed on the trip's own page with what they add up to */
const bookingsBlock = `${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("cost")
properties:
  note.date:
    displayName: Date
  note.cost:
    displayName: Cost
  note.paid:
    displayName: Paid
  note.confirmation:
    displayName: Confirmation
views:
  - type: table
    name: Bookings
    order:
      - file.name
      - cost
      - paid
      - date
      - confirmation
    sort:
      - property: date
        direction: ASC
    summaries:
      cost: Sum
      paid: Checked
  - type: chart
    name: Where the money goes
    chart: hbar
    x: type
    y: cost
    aggregate: sum
    title: Cost by type
${F}`

const booking = (trip: string, type: string, day: number, cost: number, paid: boolean, confirmation: string, body = '') => `---
trip: "[[${trip}]]"
type: ${type}
date: {{day:${day}}}
cost: ${cost}
paid: ${paid}
confirmation: ${confirmation}
---
${body}`

// Travel planner: trips from someday to done, each with its days, bookings and packing list
export const TRAVEL: Record<string, string> = {
  'Start here.md': `# Travel planner

Every trip gets a page: the plan for each day, what's booked and what it costs, and a packing list to tick off on the way out.

${F}steps
step: Add a trip
In [[Trip board.base|the trips]], press New in the column it belongs in. Dreaming is for places you'd love to go one day.

step: Book things
In [[All bookings.base|the bookings]], press New for each flight, stay or ticket, and choose which trip it's for. It shows on the trip's page, and the trip board adds it up against the budget.

step: Pack and go
Tick off the packing list on the trip's page. When you're home, move the trip to Done and write down what you'd do again.
${F}

## Coming up

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/Trips")
    - stage != "Done"
    - start
formulas:
  booked: file.backlinks.map(value.asFile()).filter(value.properties.cost).map(value.properties.cost).reduce(acc + value, 0)
properties:
  note.start:
    displayName: Leaving
  note.budget:
    displayName: Budget
  formula.booked:
    displayName: Booked
views:
  - type: table
    name: Next trips
    order:
      - file.name
      - start
      - budget
      - formula.booked
    sort:
      - property: start
        direction: ASC
${F}

## All trips

![[Trip board.base#By stage]]
`,
  'Trips/Lisbon.md': `---
stage: Booked
where: Lisbon, Portugal
start: {{day:60}}
end: {{day:65}}
people: 2
budget: 1800
---
# Lisbon

Five days of hills, tiles and custard tarts, with a day trip to Sintra.

## Plan by day

${F}tabs
sync: off
tab: Day 1
- [ ] Land at 14:05, metro to the apartment
- [ ] Walk up to a viewpoint for sunset
- [ ] Dinner in Alfama
tab: Day 2
- [ ] Tram up to the castle early, before the crowds
- [ ] Afternoon at the tile museum
tab: Day 3
- [ ] Train to Sintra from Rossio
- [ ] Palace gardens, lunch in town
tab: Day 4
- [ ] Food tour at 11
- [ ] Bookshops and a long lunch
tab: Day 5
- [ ] Belém: the tower and the tarts
- [ ] Last dinner somewhere with a view
tab: Day 6
- [ ] Pack, coffee, flight home at 12:40
${F}

## Bookings

${bookingsBlock}

## Packing

- [x] Passports
- [x] Travel adapter
- [ ] Comfortable walking shoes
- [ ] Light rain jacket
- [ ] Sunglasses and sunscreen
- [ ] Phone charger and power bank
- [ ] Some cash for the trams

## Links

- Boarding passes: in the airline app
- Map of the places we've saved: add the link here

## Ideas

- A fado night, if we have the energy
- Ask the host about a beach day in Cascais
`,
  'Trips/Weekend in the mountains.md': `---
stage: Done
where: The Lake District
start: {{day:-52}}
end: {{day:-50}}
people: 2
budget: 450
---
# Weekend in the mountains

## Bookings

${bookingsBlock}

## What we'd do again

- The ridge walk on Saturday, but start earlier
- The pub with the fire. Book a table

## What we'd skip

- Driving up on a Friday night
`,
  'Trips/Japan in autumn.md': `---
stage: Dreaming
where: Kyoto and Tokyo
start:
end:
people: 2
budget: 5000
---
# Japan in autumn

Two weeks in November when the leaves turn.

## Ideas

- Temples in Kyoto early in the morning
- A night in a ryokan with a hot spring
- A day of walking around Tokyo with no plan
`,
  'Trips/Barcelona with friends.md': `---
stage: Planning
where: Barcelona, Spain
start: {{day:150}}
end: {{day:153}}
people: 5
budget: 900
---
# Barcelona with friends

## To decide

- [ ] Which weekend works for everyone
- [ ] One big flat or two small ones
`,
  'Bookings/Lisbon flight out.md': booking('Lisbon', 'Flight', 60, 312, true, 'K7QM2P'),
  'Bookings/Lisbon flight home.md': booking('Lisbon', 'Flight', 65, 268, true, 'K7QM2P'),
  'Bookings/Lisbon apartment.md': booking('Lisbon', 'Stay', 60, 640, false, 'HX48213', '# Lisbon apartment\n\nCheck in from 15:00. Keys in the lock box, the code comes the day before.\n'),
  'Bookings/Lisbon food tour.md': booking('Lisbon', 'Activity', 63, 130, true, 'FT2291'),
  'Bookings/Train to Sintra.md': booking('Lisbon', 'Transport', 62, 20, false, ''),
  'Bookings/Lake cottage.md': booking('Weekend in the mountains', 'Stay', -52, 290, true, 'LK7730'),
  'Bookings/Fuel and parking.md': booking('Weekend in the mountains', 'Transport', -52, 85, true, ''),
  'Trip board.base': `${inFolder('Trips')}formulas:
  nights: if(start && end, (date(end) - date(start)).days, "")
  booked: file.backlinks.map(value.asFile()).filter(value.properties.cost).map(value.properties.cost).reduce(acc + value, 0)
  left: if(budget, budget - formula.booked, "")
properties:
  note.stage:
    displayName: Stage
  note.where:
    displayName: Where
  note.start:
    displayName: Leaving
  note.people:
    displayName: People
  note.budget:
    displayName: Budget
  formula.nights:
    displayName: Nights
  formula.booked:
    displayName: Booked
  formula.left:
    displayName: Left to spend
views:
  - type: board
    name: By stage
    template: "{{template:Trip.md}}"
    groupBy:
      property: stage
      direction: ASC
      order: [Dreaming, Planning, Booked, Done]
    order:
      - file.name
      - start
  - type: table
    name: All trips
    template: "{{template:Trip.md}}"
    order:
      - file.name
      - stage
      - start
      - formula.nights
      - people
      - budget
      - formula.booked
      - formula.left
    sort:
      - property: start
        direction: ASC
`,
  'All bookings.base': `${inFolder('Bookings')}properties:
  note.trip:
    displayName: Trip
  note.type:
    displayName: Type
  note.date:
    displayName: Date
  note.cost:
    displayName: Cost
  note.paid:
    displayName: Paid
  note.confirmation:
    displayName: Confirmation
views:
  - type: table
    name: All bookings
    template: "{{template:Booking.md}}"
    order:
      - file.name
      - cost
      - paid
      - trip
      - type
      - date
    sort:
      - property: date
        direction: ASC
    summaries:
      cost: Sum
  - type: table
    name: Still to pay
    template: "{{template:Booking.md}}"
    filters:
      and:
        - paid != true
    order:
      - file.name
      - cost
      - paid
      - trip
      - date
      - confirmation
    summaries:
      cost: Sum
  - type: chart
    name: Per trip
    chart: hbar
    x: trip
    y: cost
    aggregate: sum
    title: Booked so far, by trip
`,
  '@templates/Trip.md': `---
stage: Planning
where: ""
start:
end:
people: 1
budget:
---
# {{title}}

## Plan by day

${F}tabs
sync: off
tab: Day 1
- [ ]
tab: Day 2
- [ ]
${F}

## Bookings

${bookingsBlock}

## Packing

- [ ] Passport or ID
- [ ] Phone charger
- [ ] Toiletries
- [ ] Medicines
- [ ] Clothes for each day, plus one
- [ ] Something to read

## Links

## Ideas

## What we'd do again
`,
  '@templates/Booking.md': `---
trip: ""
type: Stay
date:
cost:
paid: false
confirmation: ""
---
`,
}
