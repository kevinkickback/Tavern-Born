# Character Sheet PDF Generation

This guide owns export behavior. Template geometry, provenance, and rebuilding commands live with
the [retained PDF sources](../scripts/pdf-sources/README.md).

## Pipeline

1. `CharacterSheetPage` loads the selected template and character/game-data inputs.
2. `characterSheetViewModel.ts` creates a template-neutral projection through shared calculations
   and source-qualified lookups.
3. `sheetContent.ts` selects entries without changing the character; `characterSheetPdf.ts`
   coordinates fitting, optional pages, and the completed export report.
4. The template mapper translates values to audited external field names.
5. `pdfFormAdapter.ts` fills values/appearances and supported images; `pdfAssembly.ts` registers
   copied pages and fields in one editable document.

Preview and download use the same completed export. Changes to character data, game data, template,
or preferences invalidate the preview and its report. Export never changes persisted gameplay state.
If rendering fails, the preview shows the error. Replacing the PDF or changing zoom starts a new
render.
The view model uses the [shared spell-state projection](state-management.md#spell-state), including
source-loss/restoration behavior. Export never mutates saved spell state or independent owners.

The export page supplies the raw class-feature and optional-feature lookup catalogs through named
data hooks, including lookup changes in the projection dependencies. Saved feature action text and
timing follow the same unique-match and ambiguity policy as Actions. The classic Druid's current
level-20 Archdruid rule replaces its finite Wild Shape counter with an unlimited-uses line in the
feature summary. That usage limit appears in both description modes. Full descriptions also
include the current row of the Druid's base Wild Shape table and finite recovery, and Circle of the Land's
earned Natural Recovery and Nature's Ward rules. Revised Poisoned immunity appears independently
of terrain resistance. These references use current source-qualified gains and the shared feature
fitting and continuation settings. Lost Loot wraps its class-feature text within the printed columns.
Names-only keeps the feature labels. Feat and creature export
lookups continue to use the character's filtered catalog.

When a subclass has no specialized sheet projection, the sheet can print its earned,
source-qualified feature descriptions. It resolves the literal feature references under
the selected owner. Nested fixed rules follow their parent’s earned level and counted
choice menus use the saved selections. Fixed groups that introduce a list of benefits
appear only when each referenced rule in the group is available, verified, and has printable text.

## Templates and page assembly

Entering Character Sheet selects WotC for the active character's origin ruleset (2024 when
unavailable). Edition-only routes also select WotC; explicit custom-template URLs remain supported.
PDF routes and their dependencies are lazy-loaded.

| Layout | Core pages | Optional modules |
| --- | ---: | --- |
| Wizards of the Coast (2014) | 2 | WotC companion, shared WotC spells, shared MPMB notes |
| MorePurpleMoreBetter (2014) | 4 | MPMB companion, shared WotC spells, shared MPMB notes |
| Wizards of the Coast (2024) | 2 | WotC companion, shared MPMB notes |
| Lost Loot (2024) | 2 | WotC companion, shared MPMB notes |

The six 2014 modules live in `public/pdf/2014/`; each 2024 core stays combined because both pages
contain essential character sections. Shared modules are packaged once. Output order is always
**core → companions → spells → notes**.

`characterSheetAssets.ts` plans selected assets, coalesces concurrent loads, caches immutable bytes,
and retries failures. Callers get byte copies, not shared mutable documents. Assembly fills selected
modules only and serializes once. Omitted modules contribute no artwork, fields, or fitting warnings.

## Export preferences

`characterSheetPages.ts` derives defaults from content; explicit overrides win:

- Spells default on for casting or spell selections, including racial/bonus spells and unresolved
  class profiles.
- Companions default on for active creature choices.
- MPMB notes default on. Other layouts add notes for unknown spell levels, secondary casting
  summaries, or **Continue in notes**, unless explicitly disabled.
- Users may include blank pages or omit populated supplements.

Automatic selection prefers
equipped attacks/inventory, ready spells, active actions, and attuned/equipped magic items. Each
group shows its capacity and supports manual selections or Automatic reset. Choices use stable
source-qualified spell IDs or entity/action IDs. Removed IDs are ignored; an entirely stale
nonempty selection falls back to automatic.

Description and overflow controls are independent:

- Full descriptions are the default; names-only keeps combat numbers while removing rules
  descriptions from features, traits, feats, actions, and magic items. Companion rules remain intact.
- MPMB Action, Bonus Action, and Reaction list fields contain names only. With full descriptions,
  selected action mechanics and rules text go on its notes page even in the default overflow mode;
  disabling notes reports those details as omitted. Unknown weapon-property labels display their
  abbreviation without the saved source suffix. Known weapon properties use full catalog names;
  Versatile appears once with its two-handed damage die.
- **Shorten with ellipsis** is the default overflow mode. Notes preserve unknown spell levels,
  secondary casting summaries, and MPMB action details. Otherwise, explicitly included notes pages
  remain blank.
- **Continue in notes** preserves full reference text and keeps a useful fitted beginning in each
  main-sheet box, plus a reference to the actual continuation page.

Only overrides persist in `sheetExportPreferences.ts`, keyed by character/template; automatic
choices are recomputed. Preferences never enter character files.

**Combined spell page** (2014) or **Combined spell list** (2024) in Customize PDF offers a
**Spellcasting ability** choice when two or more distinct casting abilities are available.
The choice sets the printed ability, save DC, and attack bonus from the highest-level source
using that ability. **Automatic** uses the highest-level spellcasting class. Equal class levels
follow the character's class order. Racial sources follow class sources in their existing order.
An unavailable choice falls back to Automatic. Where the automatic source's ability is unknown,
its numbers stay blank. The single spell section includes spells
from every source, labeling same-name printings by source and combining readiness for shared
spells. The 2014 forms use one shared spell module. The 2024 forms use their existing core
spell section, prioritize ready spells, and label unprepared spells. Selections that exceed
the form's capacity go to Notes when enabled.
The combined sheet uses the form's slot grid for regular multiclass Spellcasting. A separate
Pact Magic tracker above the spells shows the total and editable expended count for each Pact
slot level. The casting ability choice changes the printed casting numbers independently of
both slot pools. The tracker is part of the spell page and stays available with Notes turned off.
**Individual spell pages** keeps 2014 spell pages separate by caster. **Standard spell list**
keeps the usual 2024 spell selection and casting summary.

## Fitting and overflow

Row limits live in `characterSheetCapacities.ts`; WotC 2014 per-level spell limits derive from its
field map. Selection, mapping, and diagnostics use the same limits. The shared projection retains
all entries, including every class's Hit Dice pool, before applying template limits.

Text fitting uses widget geometry, padding, font metrics, and readable minimum sizes. Binary
searches stop at word boundaries; prewrapping avoids repeated scans of long prose.
`official2024Text.ts` accounts for different page scales and spell-row heights. Ruled MPMB boxes
retain their printed line pitch when content fits. MPMB current HP and primary ability/save DC
numbers use centered, larger text; spellcasting ability modifiers use larger dropdown text.
Compaction removes whitespace only; no AI
summarizer rewrites rules, costs, conditions, or exceptions.

`sheetNotes.ts` fills shared MPMB columns at 9 pt and paginates against their geometry. Continue
in notes retains full source text for context; original boxes never become only pointers. Copies
have independent editable fields. Disabling notes preserves fitted beginnings and records actual
omissions. `SheetExportReport` records preserved/omitted sections and actual notes-page counts;
completed exports replace estimated warnings with measured results and readable section labels.

Active conditional proficiency notes retain their complete conditions in both full and names-only
summaries, independently of unconditional Expertise values. Each exact effect ID prints once per
summary. A completed report records a note's exact ID and current text only when an included,
unshortened main field or an actual full continuation preserves it. Preflight exempts only that
matching current derived note from the unsupported-mechanic warning. A shortened field, merely enabled
Notes, stale terrain text or unrelated conditional effect cannot supply this proof; ordinary omission
and truncation warnings remain.

Class and subclass rules come from the shared character projection. Sorcerer and inherited
resource counts and recovery remain visible in both description modes. Names-only exports keep earned feature
labels and omit optional rules prose. When full action text continues in Notes, the original
feature row retains its label. Exact source and owning class determine which rules and counters
appear. A spell row and a companion or class feature can describe different parts of the same
grant and still need separate fields.

For those counters, the 2014 custom sheet puts counts and abbreviated recovery in its
limited-feature rows. Full
recovery also appears in Class Features. Other templates put counts and recovery in the feature
fields. Notes can preserve overflow. Counters with matching labels qualify their owning class
and, when needed, its source.

## Spells and companions

Both 2014 layouts use the shared spell asset per casting source, including subclasses and each
native racial owner with an applied spell. A racial suite with only future grants does not get
a page or a casting summary until it has an applied spell.
An empty spell profile from a resolved noncasting class also leaves the optional page off.
Regular casters repeat the shared multiclass pool; Pact Magic retains its separate pool. Maxima
derive from parsed progressions and usage is clamped without changing the character. Each page
deduplicates and determines preparation independently, including always-prepared and ready
known-caster spells. Racial owners retain their own rows and casting numbers; bonus and unresolved nonracial profiles
stay on the first source page. Racial pages print no shared or Pact class slots.
Per-level overflow continues onto extra spell-page copies independently of the long-text setting.

UI and PDF reuse the same effect-aware casting-number calculation with effective scores,
total-level proficiency and global/profile-specific effect declarations. Parent and ordinary child
abilities remain independent. Unknown or unselected ability produces unknown numbers, rather than
using another owner's ability or assigning a fictitious class level.

PDF Actions and spell rows use the complete exact race context and native selected relation.
Versions suppress parent mechanics; ordinary owners remain separate. Missing either context member
retains the applied snapshot. Exact target lookup cannot borrow another printing's level or rules.
Resolve each owner's saved kind before deduplicating exact rows. When admitted saved owners
disagree and exact metadata is absent, retain an explicit unknown level and its Notes explanation;
one owner's cantrip cannot erase another owner's leveled contribution. Same-kind overlaps retain
one row. Fixed/readiness fields mirroring an owner's cantrip do not create a kind conflict.
Restored exact spell metadata remains authoritative for numeric level.
With spell metadata absent, an exclusively saved cantrip remains a cantrip; a known leveled target
has explicit `?` numeric level. Official 2014 pagination never places that target in a cantrip field. Its name
and unknown-level explanation continue in notes by default when notes are enabled; disabled notes
report the omission. Automatic selection preserves these explanations even for unprepared spells
or rows beyond printed capacity. Explicit manual selection limits explanations to its selected
rows; omitted optional 2014 spell pages suppress them.
Characters without a resolved casting source use a neutral unknown-level Notes section. This
includes bonus-only characters and unprepared class selections whose class data is unavailable;
it creates no casting owner or spell page and follows the same selection and omission policies.
Export remains immutable and preserves independent preparation and usage.

MPMB spell fields use a `WotC__` prefix; extra caster/continuation copies have distinct prefixes.
Each 2024 form has one casting summary and fixed spell rows; excess spells and secondary summaries
continue in notes when enabled, rather than duplicating mixed-content core pages.
Secondary casting summaries are preserved in notes with the default ellipsis setting as well.
Explicitly disabling notes records their omission. Optional spell-page omissions retain their
existing overflow suppression.

`buildCompanionSheetData` resolves active source-qualified creature choices; external field
names/geometry belong in `companionSheetMapping.ts`. Each active creature gets an independent
editable page, or one blank page when requested without a creature. Unresolved choices retain
their names. Supported formulas use the owning class, including 2024 Primal Companion AC, damage,
HP, Hit Dice, and proficiency. Unknown formulas and conditional defenses remain prose; unstored
runtime values remain blank. Overflow uses shared notes when enabled, never separate companion
continuation pages.

## Preflight and deliberate limits

Clean exports download immediately. **Before you download** groups unresolved character choices,
missing content, and mechanics to track separately; download remains allowed.
`getPdfDownloadPreflight` excludes fit, capacity, and overflow diagnostics because Customize PDF
owns those choices. Dialog title/actions stay visible on short viewports.

- Omitted pages generate no capacity/fitting warnings; omitting spell pages also suppresses
  spell-readiness warnings and removes their overflow from both notes defaults and generation.
- Structured racial senses described in exported traits need no separate warning. Match resolved
  race name/source; manual adjustments and unrepresented senses still qualify.
- The shared gameplay-trait helper excludes descriptive Age while retaining the ancestry's
  original reference text and the character's Age field.
- Customize PDF offers color, greyscale, or no images on the 2014 forms. This controls the
  character portrait and source-qualified organization or custom emblem. It leaves template
  artwork intact. The 2024 forms have no portrait or emblem fields. Faction text alone cannot
  identify artwork. When an MPMB emblem is absent or omitted, its image slot is blank.
  Embedded image data from a saved character is limited to 5 MiB of image bytes.
  A PDF can still export when an optional portrait or emblem cannot be used.
- Organization and ally prose resolves 5etools tags to plain text for PDF output while leaving
  saved character text and source-qualified selections unchanged.
- Action columns exclude inactive entries, weapon attacks already printed in the attack table,
  and prose-only features without reliable timing.
- Unsupported MPMB JavaScript helpers, per-shot ammunition dots, and daily lifestyle calculations
  are not inferred. Both ammunition name/count fields are mapped independently.

## Verification

Focused suites under `tests/lib/` cover projection, source identity, optional-page assembly,
companion formulas, selection/overflow, actual filling, saved appearances, and every mapper's
field contract against all four shipped layouts. Integration tests cover preferences, hints,
routing, preview invalidation, and download warnings.

`tests/e2e/pdf-templates.spec.ts` previews/downloads all layouts, reopens the AcroForm, and rejects
malformed PDF operator warnings. Companion and organization E2E checks exercise creature mapping
and emblem embedding.

Importable full-coverage and Beast Master fixtures cover both rulesets. Regenerate them with
`npm run generate:test-fixtures` using external `data/`; validation rejects unresolved references
and checks choice eligibility, readiness, and matching-template capacities. Fixtures contain no
copied rules prose. Reimport local copies after fixture changes; export never rewrites characters.

For source/geometry changes, follow the [template maintenance checks](../scripts/pdf-sources/README.md#rebuild-runtime-assets)
and visually inspect every page. General gates live in [Testing Map](testing-map.md#commands).
