# Change Log

## [0.10.0] - 2026-12-20

### 🔗 References and rename

- **Find All References** (`Shift+F12`) for styles, components, triggers and variables - on the definition or on any reference - and for image paths. References follow the renderer's lookup order: a layout-level style or variable hides the theme one with the same name, so their references are kept apart. Style references by path (`/text/base`) count too.
- **Variables** from `global_vars.json`, `vars/` folders, localization `Vars`, public properties and block `Vars`: usages in expressions (`{Primary}`, `{Colors.{Team}}`, `{A > 3}`), public properties as `<Name>` and in `Presets`, variables set by triggers (`Var`, `ComponentVar`). Converter options (`, Converter=..., Parameter=...`) and quoted text are skipped.
- **Rename** (`F2`) of a style, component, trigger or variable updates the definition and every reference resolving to it, in all theme files (a localization variable in every localization file). When expressions in the theme may produce the old name (e.g. `"Component": "{Type}Card"`, `{{Prefix}Color}`), the rename preview opens, as those can't be updated.
- **CodeLens** "Used in N places" (or "Not used") above style, component and trigger definitions and above variables in `global_vars.json`, `vars/`, localizations and public properties; can be turned off with `rltThemeHelper.codeLens.enabled`
- **Unused styles, components, triggers and variables** are shown faded. Names that expressions may produce, names defined more than once (it's unknown which definition the renderer picks) and the variables the renderer reads by itself (`FontNameDefault`, `FontSizeDefault`, `ForegroundDefault`) are not reported. Variables count as used when their name appears anywhere, also where it can't be resolved (e.g. in components rendered in different layouts).

### 🖼️ Unused images

- **Possibly unused images are greyed out in the Explorer**, with the tooltip "Possibly unused image - no reference found in the theme"; folders holding only such images too
- **RLT: Find Unused Images** (command palette, or right-click on an `images` folder) lists them with their size and a preview; nothing is deleted
- An image counts as used when an image property resolves to it, when any text in the theme equals its path (also without the extension, e.g. a variable value) or when a path with expressions may produce it (`tyres/{Item.Tyres}.png` uses every `tyres/*.png`). Folders the renderer reads by itself (`flags`, `logotypes`, `driver_avatars`, `liveries`) are skipped. Paths built only from data (`{Item.Team.LogotypePath}`) can't be checked, hence "possibly".

### 🧰 Other

- **RLT: Add Global Variable** is in the editor's right-click menu in theme files (still also `Ctrl+Alt+R V`)
- **Quick fix "Create global variable '…'"** on the unknown-variable warning: adds the variable to `global_vars.json` and opens it with the value ready to type

## [0.9.0] - 2026-12-03

### 🖼️ Image paths

- **Completion** of image paths in `Source` of image blocks, `ImageOptions.Path` / `DefaultPath`, `BackgroundImage`, `DefaultBackgroundImage` and `ColorImage`: folders and `png` / `jpg` / `jpeg` files of the layer, layout and theme `images` folders, one folder at a time, with a thumbnail preview
- **Go to definition and hover** on an image path: opens the image / shows where it's found and a preview
- **Warnings for missing images**, with a "Change to '…'" quick fix when a similar path exists; components and styles outside layouts are checked against the images of every layout and layer. Paths that are expressions (`{Item.Team.LogotypePath}`, `tyres/{Item.Tyres}.png`) are not checked.
- **Hint for paths without a file extension** (e.g. `media/banner` when `media/banner.png` exists), with a quick fix adding it
- Images are looked up like the renderer does: layer folder → layout folder → theme, ignoring letter case

## [0.8.0] - 2026-10-15

### 📈 Charts and lap history (RLT 0.9.9)

- **Chart shapes**: `ShapeType` `line` and `polyline`, `Stroke` (`StrokeOptions`), `X1` / `Y1` / `X2` / `Y2`, `GapX` / `GapY`, `Points`, `PointX` / `PointY`, `MissingData`, `Smoothing`, `Markers` (`MarkerOptions`) and `Scale` (`ScaleOptions`, incl. band axes)
- **`PlotPosition`** places a block at a data point of a chart; **canvas** accepts `ItemStackOptions` to repeat a template per item (one line per driver)
- **Completion** of `PointX` / `PointY` with the properties of the `Points` items (e.g. `Lap`, `Position` of `{Item.LapPositions}`)
- **Snippets**: `Chart - lines` and `Chart - bars`
- **API models**: lap history data — `LapPositionInfo`, `WeatherPointInfo`, `TrackStatusPeriodInfo`, per-lap `LapInfo` fields (position, gaps, tyre wear, pit laps, track status, weather), `DriverSessionRenderData.LapPositions`, session `LeaderLapsCount`, `LeadChanges`, `WeatherTimeline`, `SafetyCarPeriods`
- **API models (0.9.9 preview-3)**: `Season.NextEvent` and `Events.NextEvent`; C# `long` fields (e.g. `TimeMs`) are numbers

### 🧱 More RLT 0.9.9 block options

- **`BorderRadius`** (one value or `"top-left, top-right, bottom-right, bottom-left"`) and `BorderRadiusTL` / `TR` / `BR` / `BL` for rounded corners
- **`DistinctMember`**, **`ExcludeFilterMember`** and **`ExcludeFilterMemberValue`** in item stacks and tables (previously reported as errors); their values are item members, not variables, so they're not checked by the unknown-variable warnings
- **Table column groups**: `ColCount` and `ColGroupSpacing`
- **`WidthStretch`** for grid and table columns: the schema suggested `IsStretchWidth`, while themes (incl. the default theme) use `WidthStretch` as the docs now say; `IsStretchWidth` is marked deprecated

## [0.7.1] - 2026-10-05

### 🐛 Bug Fixes

- **New blocks no longer show "Missing property Component"** - a block without `BlockType` (e.g. `{}` right after typing it) was treated as a component, and got the property suggestions of every block type. Block-type specific rules now apply only once `BlockType` is set.

## [0.7.0] - 2026-10-01

### ⚠️ Warnings for unknown names

- **Unknown `Style`, `StyleBasedOn`, `Component`, `Trigger` names and `{Variables}`** are underlined as warnings in theme files, with a **"Change to '…'" quick fix** when a similar name exists (e.g. `DarkBleu` → `DarkBlue`)
- Conservative, to avoid false alarms: expressions, sort/filter members (`OrderBy`, `SortMember`, `FilterMember`), data roots (`Item`, `Session`, …), component parameters passed in `ComponentOptions.Vars`, variables set by triggers and names differing only in letter case are not reported
- Only in theme folders (with `theme_description.json`); can be turned off with the `rltThemeHelper.diagnostics.enabled` setting
- **Letter case**: go to definition, hover and variable values also find names that differ only in letter case, as published themes rely on it
- Public properties without a `DefaultValue` are recognized as variables

### ✅ Validation for all theme resource files

- **Style files** (`styles/` at theme, layout and layer level, any subfolder, and theme-level `styles.json`) are validated as full blocks: all block properties and `*Options`, `StyleName` / `StyleBasedOn`. A single-style file may omit `StyleName`; in style arrays and inline `Styles` it is required.
- **Trigger files** (`triggers/` folders): one trigger or an array of triggers
- **Variable files** (`vars/` folders, same rules as `global_vars.json`): string, number or boolean values, names without dots
- **Layers stored in folders** (`layer*/<file>.json`) get the layer schema like `layer*.json` files
- **Add Global Variable** no longer accepts dots in names (variable names must not contain spaces or dots) and always creates a plain key

### 🧭 Go to definition and hover

- **Go to definition** (`F12`, `Ctrl+Click`, *Peek Definition*) for `Style`, `StyleBasedOn`, `Component` and `Trigger` values, `{Variables}`, `<PublicProperties>` and `[LocalizationKeys]`, jumping to the exact line of the definition
- **Hover** on style, component and trigger names: where the name is defined (enclosing block, layer, layout or theme), a link to the file, the definition, and the `StyleBasedOn` chain of styles; tells when a name is not found

### 🔎 Renderer lookup order

- **Styles, components and triggers** are looked up like the renderer does: enclosing blocks' `Styles` / `Components` → layer folder → layout folder → theme (including theme-level `styles.json`). Completion shows the level (`Local`, `Layer`, `Layout`, `Theme`) and only offers inline definitions from enclosing blocks.
- **Variables** follow the documented priority: block `Vars` → public property defaults → localization `Vars` → layer / layout / theme `vars/` folders → `global_vars.json`. Inlay hints, color swatches and variable completion now show values from block `Vars` and the other levels (previously only `global_vars.json`), and tooltips name the source.

## [0.6.0] - 2026-09-30

### ⌨️ Keyboard shortcuts changed

- **RLT: Show Snippets** is now `Ctrl+Alt+R S` (was `Ctrl+K Ctrl+S`, which is VS Code's own *Keyboard Shortcuts* shortcut)
- **RLT: Add Global Variable** is now `Ctrl+Alt+R V` (was `Ctrl+K Ctrl+V`)
- Both work in JSON editors only. To bring back the old keys, assign them in *File → Preferences → Keyboard Shortcuts* (search for *RLT*)

### 💡 Completion, converters and snippets

- **New block properties** (Flex Renderer manual): `RenderForce`, `MinWidth`, `MinHeight`, `PositionZ`, `Vars`, `DefaultBackgroundImage`, `BackgroundImageFitMode` (`UseBackgroundCrop` marked as legacy), `PanelOptions` for stack/dock/itemstack
- **Options**: `ImageOptions.DefaultPath`, `Rotation` and `RotateAroundCenter` for images and shapes, `ColorizeOptions.ColorImage` / `ColorImageMode`, table column `MultiColumnLimit` / `MultiColumnIndexStart` / `MultiColumnIndexEnd`; header templates get stack, dock, grid and itemstack properties
- **Data converters**: `NumberIsZero`, `NumberIsNotZero`, `NumberToSignedString`, `GetStringLength`, `MaxStringLength`; every converter shows its description, parameter type and an example
- **Snippets**: fixed `Canvas` block type, `BlendPercentage` as a number, unclosed `Setters` array in `Trigger - single`, trailing commas in 7 snippets; new `Grid`, `Layout Description`, `Localization`, `Trigger - external`, `Colorize - image mask` snippets and choices for enum values
- **Localization**: the default localization from `DefaultLocalizationId` is now found by its `Id` field (previously always fell back to `english.json`)

### 🔮 Data completion (Renderer API v0.9.8)

- **API models updated to v0.9.8** - 14 new classes (team multiseason statistics, `LapInfo`, `DisplayNamePart`, `TeamSeasonChampionshipDetails`, ...) and new properties, e.g. driver `DisplayName` / `FirstName` / `LastName` / `Gender`, session `MostLapsLedDriver` / `Date`, driver session `Laps`, `Lap0`–`Lap5`, `Stint0`–`Stint4`, track `Type` / `Layout`, event `Name` / `EventType`
- **All root objects** - `DeepRatings`, `Teammates`, `TeamStandingsMultiseason`, `TeamStatistics`, `TeamsStatistics`, `DriverStatistics`, `DriversStatistics`, `TrackStatistics`, `TracksStatistics`
- **Render type aware** - `DriverInfo` and `Penalties` use the class of the layout's `RenderType` (`DriverSession`, `PenaltySeasonStatistics`)
- **`ParentItem.`** completion in nested tables and item stacks
- **Nested sources resolved by type** - `Item.Stints`, `Item.Laps` etc. are resolved through the class of the outer item instead of guessing by name, also for components used inside nested iterations (e.g. `Lineups.Teams` items are `LineupTeamCarRenderData`, not `TeamRenderData`)
- Model generator: single API request for the file list (no rate limit issues), optional `GITHUB_TOKEN`, fails instead of generating from a partial download, removes models of deleted classes

### ✅ Validation (no more false errors on valid themes)

- **All render types** - `DeepRatingsSeason`, `Teammates`, `TeamStandingsMultiseason`, `TeamStatistics`, `TeamsStatistics`, `DriverStatistics`, `DriversStatistics`, `TrackStatistics` and `TracksStatistics` are accepted in `layout_description.json` (the default theme failed validation)
- **layout_description** - `RenderCaptions` is an object with known keys, new `IsShowsAsSegmentQual`, `RenderDataType` values are checked against the `RenderType`
- **Expressions everywhere** - numeric, boolean and enum block properties (e.g. `Orientation`, `Spacing`, `HorizontalAlignment`, table column `Width`, `ColorizeOptions.Enabled`, `TextOptions.Wrap`) accept `{Expression}` and `<PublicProperty>`, including nested expressions in margins and paddings
- **Triggers** - `TriggerName` is allowed, conditions and values accept any type (e.g. `true`, `0.5`), setter values can be nested options objects
- **Logotypes** - variants `outline`, `alternativedark`, `alternativelight` (any letter case), removed `Grayed` variant and `Season` category, `Category` is required, `SetVariantByDefault` defaults to `false`
- **Other** - `TextOptions.RotateAroundCenter`, grid rows/columns without all fields, any `Version` format, single-file components referenced by path without `ComponentName`

### 🐛 Bug Fixes

- **Completions work while typing** - Component/Style/Trigger and `Item.` suggestions no longer disappear when the file is temporarily invalid JSON
- **Tolerant JSON parsing** - trailing commas and `//` inside strings (e.g. URLs) no longer break global variables, localizations or completions
- **One broken file no longer disables completions** - an invalid file in `styles/`, `triggers/` or `components/` is skipped instead of breaking suggestions for the whole theme
- **Multi-theme workspaces** - the theme is detected from the edited file (nearest `theme_description.json`), so opening a folder with several themes works
- **`Item.` in nested tables** - suggestions use the nearest `ItemsSource`, `Item` inside an `ItemSource` expression refers to the outer item, and bindings like `<{Var.Path}>` or `{Path, Converter=...}` are resolved
- Style suggestions no longer include component names from `Components` arrays
- Inlay hints: no duplicate hints for nested variables, no `[object Object]` values, hints refresh after editing `global_vars.json` or localizations
- **Add Global Variable** keeps comments and formatting of `global_vars.json` (and can be undone)
- **Missing API models** - the model generator now also reads C# `struct` and `record` types, adding `TyresStint`, `TyreStintInfo`, `TyreTypeInfo`, `TyreWear`, `DriverFeatureInfo`, `LayoutInfo`, `PointsValue` and `RatingValue` — `Item.` completion now works for stints and driver features, and `LayoutInfo.` completion works
- **Color swatches for variables** - a `{Variable}` that was the only variable in a multi-line JSON object got no color swatch
- **Nested variables** - `{Colors.{TeamName}}` is now resolved (the nested reference at the end of the expression was cut off)
- **Component/Style/Trigger completion on one line** - also works when other properties precede the key on the same line, e.g. `{ "BlockType": "text", "Style": "`

### 🔧 Technical Changes

- **TypeScript** - sources moved to `src/` and migrated to strict TypeScript, bundled with esbuild into `dist/extension.js` (`jsonc-parser` included, smaller VSIX)
- **Unit tests** - mocha tests for core modules and all providers, running in node against a sample theme in `test/fixtures` (`npm test`)
- **CI** - lint, typecheck, tests and build on every pull request
- New `core/` modules: theme context with cached global variables, localizations and name indexes (invalidated by a file watcher), shared variable/color resolution, `jsonc-parser` based JSON handling
- `Component`, `Style` and `Trigger` completion merged into one `NameCompletionProvider`
- `ItemPropertyCompletionProvider` simplified (syntax tree instead of manual path search, no per-keystroke logging)
- Extension no longer activates on every VS Code startup — only in workspaces containing `theme_description.json` or when a JSON file is opened
- Smaller VSIX package — development files (scripts, docs, CI, notes, source icons) are excluded
- Release workflow now builds the `.vsix` with `vsce` instead of zipping the repository
- Removed unused code (`completionProvider.js`, `SnippetCompletionProvider`)
- Fixed typos in data converter descriptions

## [0.5.1] - 2026-03-06

### ✨ New Features

- **Trigger Name Autocomplete** - Smart completion for `"Trigger"` property with suggestions from `triggers/` directory

### 🎯 Improvements

- **Source File Links** - Completion items for Components, Styles, and Triggers now include clickable links to their source files
- **Better Icons** - Style completions now display with color icon instead of generic value icon
- **Enhanced Documentation** - Completion items show whether they are defined globally (in dedicated folders) or locally (in current file)

### 🔧 Technical Changes

- Extended source tracking system for all completion providers
- Added `TriggerNameCompletionProvider` with Event completion kind
- Updated `extractPropertyNames` and `extractPropertyNamesFromCurrentFile` to track file paths
- Modified `getPropertyNames` to calculate and pass relative file paths

## [0.5.0] - 2026-03-06

### ✨ Major Features

#### 🔮 Item Property Autocomplete

- Intelligent autocomplete for `Item.*` properties based on `ItemsSource` context
- Powered by real C# API models from RacingLeagueTools renderer
- Support for 46 API classes with 1000+ properties:
  - Session: `DriverSessionRenderData`, `SessionRenderData`, `StandingsSessionRenderData`
  - Season: `DriverSeasonRenderData`, `TeamSeasonRenderData`, `EventRenderData`, `LineupRenderData`
  - Standings: `StandingsSeasonRenderData`, `DriverEventRenderData`, `TeamEventRenderData`
  - Championship: `DriverRenderData`, `TeamRenderData`, `CarRenderData`, `TrackRenderData`
  - Statistics, Penalties, League roles, and more
- Root object support: `{Session.`, `{Event.`, `{DriverInfo.`, `{Season.`, `{Standings.`
- Nested navigation with autocomplete at each level: `{Item.Team.Nation.Code}`
- Collection indexing: `{Item.Driver0.Name}`, `{Item.Driver1.Name}`
- Component → Layout discovery: finds `ItemsSource` from component usage in layouts
- Inheritance support: shows properties from base classes
- Context information display: shows object type, source, and navigation path
- Rich documentation with property types (string, int, bool, collections)
- Debug output panel "RLT Item Provider" for troubleshooting
- 36 ItemsSource → Class mappings for context detection
- Expression-bodied properties support (Driver0, Driver1, etc.)
- Fallback mappings for helper classes

### 📝 New Files

- `Providers/ItemPropertyCompletionProvider.js` - Main autocomplete provider
- `api_models/*.json` - 46 class schemas + mapping.json
- `Providers/ITEM_PROVIDER_README.md` - Detailed documentation

## [0.4.0] - 2025-11-26

### ✨ Major Features

#### 🎨 Interactive Color Picker

- Click on color box next to any color value to open color picker
- Support for multiple color formats:
  - `#RRGGBB` - Standard hex format
  - `#AARRGGBB` - RLT format with alpha channel first
  - `RRGGBB` / `AARRGGBB` - Hex without # (for Color/Foreground/Background properties)
  - `R,G,B` - Comma-separated RGB values
  - `R,G,B,A` - Comma-separated RGBA values
- Easy conversion between color formats via dropdown
- Visual color indicators appear next to all color values
- Smart detection excludes layout properties from color recognition
- Global variables that resolve to colors show as read-only color indicators

#### 💡 Global Variables Inline Hints

- Shows resolved values of variables as grayed-out inline hints
- Supports complex variable patterns:
  - `{VariableName}` - Simple variable reference
  - `{{VariableName}}` - Double brace format
  - `{Variable.Property}` - Nested property access with dot notation
  - `{Some{Nested}Value}` - Complex nested variable resolution
  - `[LocalizationKey]` - Localization strings from `localizations/*.json`
- Smart localization file selection based on `DefaultLocalizationId` in theme_description.json
- Color indicators for variables that resolve to color values
- Clickable links in tooltips to quickly navigate to source files
- Real-time updates when global_vars.json or localization files change

#### ⌨️ New Commands & Shortcuts

- **`Ctrl+K Ctrl+S`** - Show RLT Snippets (improved from old `Ctrl+Alt+R`)
- **`Ctrl+K Ctrl+V`** - Add Global Variable
  - Smart insertion: replaces selection with `{VariableName}` and uses selected text as value
  - Creates/updates `globals/global_vars.json` automatically
  - Opens file with value selected, ready to edit

### 🔧 Improvements

- Enhanced layout property detection with comprehensive keyword matching:
  - Excludes properties/variables containing: margin, padding, spacing, gap, offset, indent, size, width, height, radius, border, thickness, distance, position, coordinate
  - Case-insensitive matching prevents false color detection on layout values
- Improved JSON parsing with better error handling for files with comments
- Removed deprecated hover color provider (fully replaced by color picker)

### 📦 Technical Changes

- Refactored color detection logic with `isLayoutProperty()` method
- Added `ColorPickerProvider` with support for 8+ color formats
- Added `GlobalVarsInlayHintsProvider` with nested resolution support
- File watchers for automatic updates on configuration changes

## [0.3.2] - 2025-11-25

- Extended support for variables combinations
- Refactored extension.js structure for better code organization
- Updated .gitignore file
- Minor fixes

## [0.3.1] - 2024-10-25

- Removed unused commands
- Added hover color provider
- extended common scheme by HeightPercent and WidthPercent properties
- extended Trigger scheme by Trigger property for name
- some cleaning work on code

## [0.3.0] - 2024-07-18

- Added properties for ColorizeBackground json schema
- Added Snippet provider for blocks:
  - BlockRoot
  - Canvas
  - ColorizeBackground
  - Component (create)
  - Component (use)
  - Dock
  - Image
  - ItemStack
  - Public Property
  - Shape
  - Stack
  - Style (definition)
  - Table
  - Table - Column
  - Table - MultiColumn
  - Text
  - Theme Description
  - Theme Link
  - Trigger (single)
  - Trigger - Setter

## [0.2.2] - 2024-07-01

- Added completion provider for styles defined globally and inside block-containers

## [0.2.1] - 2024-06-29

- Added completion provider for Data Converters
- Extended json schema to allow define Components in block-containers
- Extended completion provider for global components to allow use with array of components in single file
- Extended completion provider for components defined in block-containers

## [0.2.0] - 2024-06-28

- Added completion provider for global components
- Added completion provider for global variables
- Added ForceLiveriesLoading property to theme_description.json

## [0.1.13] - 2024-06-11

- Fixed wrong $ref to TriggerPropertyItem properties

## [0.1.12] - 2024-05-29

- Fixed properties for RequiredLogotypeVariants in theme_description.json

## [0.1.11] - 2024-05-14

- Extended TriggerPropertyItem properties

## [0.1.10] - 2024-05-11

- Added Status Bar Item with support information for the currently open file in the active editor
- Extended theme_description.json properties
- Changed main icon of extension

## [0.1.9] - 2024-05-07

- Disabled additional properties for public_properties.json
- Changed schema for TableOptions property

## [0.1.8] - 2024-05-05

- Adjusted Component related properties logic
- Disabled addtional properties for GridOptions, ItemStackOptions,
- Added examples for some properties
- Added Template deprecation message for ItemStackOptions
- Added string type value for MaxHeight, MaxWidth,
- other minor changes

## [0.1.7] - 2024-05-01

- TextOptionsExtern marked as deprecated
- Property Component moved from ComponentOptions to main block, disabled additional properties
- Added Required StyleName for Style Block
- Added Object as allowed type for Trigger Values [#1](https://github.com/kaaac/rlt-theme-helper/issues/1)

## [0.1.6] - 2024-04-30

- allowed use variable values in paddings, margins, itemstackoptions and more
- changed logic for layout_description schema
- changed component logic and properties for 0.9.5 renderer
- added schema for global_vars.json

## [0.1.5] - 2024-04-25

More adjustments for 0.9.5 and other possible types of values for specific properties

## [0.1.4] - 2024-04-23

### Added

- localization support for 0.9.5

## [0.1.3] - 2024-04-21

### Fixed

- Dictionary type and properties

## [0.1.1-0.1.2] - 2024-04-21

### Changed

- Cleaning up the code

## [0.1.0] - 2024-04-20

### Changed and Added

Adjustments and additions to renderer api v0.9.5-preview1:

- changed filematch for layers
- support for theme_description.json
- support for style property
- support for public_properties.json

## [0.0.3] - 2024-04-18

Adjusted possible types of data for blocks

- RenderIf - added possible type of value string with patter for variable
- TextOptions - Removed property Text from required list

and other minor fixes

## [0.0.2] - 2024-04-18

Added Logic for nested blocks

## [0.0.1] - 2024-04-18

Initial release
