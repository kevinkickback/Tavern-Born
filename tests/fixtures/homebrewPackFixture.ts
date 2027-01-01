export const homebrewSource = 'OakfieldWorkshop'

export const homebrewPackFixture = {
  _meta: {
    sources: [
      { json: homebrewSource, full: 'Oakfield Workshop', abbreviation: 'OW', version: '1.0.0' },
    ],
    dateAdded: 1780000000,
    dateLastModified: 1780000000,
    edition: 'one',
  },
  spell: [
    {
      name: 'Cinder Signal',
      source: homebrewSource,
      level: 1,
      school: 'V',
      time: [{ number: 1, unit: 'action' }],
      range: { type: 'point', distance: { type: 'feet', amount: 30 } },
      duration: [{ type: 'instant' }],
      entries: ['A spark travels to a point you can see.'],
      classes: { fromClassList: [{ name: 'Wizard', source: 'XPHB' }] },
    },
  ],
  item: [
    {
      name: 'Canvas Wrap',
      source: homebrewSource,
      type: 'G|XPHB',
      rarity: 'none',
      value: 20,
      weight: 1,
      entries: ['A square of heavy canvas.'],
    },
  ],
}
export const homebrewRacialPackFixture = {
  _meta: {
    sources: [{ json: 'MarshHB', full: 'Marsh people', abbreviation: 'MHB', version: '1' }],
    edition: 'classic',
  },
  race: [
    {
      name: 'Marshfolk',
      source: 'MarshHB',
      size: ['M'],
      speed: 30,
      darkvision: 60,
      entries: ['Marsh people.'],
    },
  ],
  subrace: [
    {
      name: 'Tide Child',
      source: 'MarshHB',
      raceName: 'Marshfolk',
      raceSource: 'MarshHB',
      speed: { walk: 35, swim: 20 },
      darkvision: 120,
      skillProficiencies: [{ insight: true, perception: true }],
      entries: ['Tidal senses.'],
    },
  ],
}
