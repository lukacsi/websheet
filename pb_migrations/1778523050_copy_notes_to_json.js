/// <reference path="../pb_data/types.d.ts" />
// Runs between 1778523009 (text `notes` renamed to `notes_legacy`, empty JSON
// `notes` added) and 1778523099 (drops `notes_legacy`), which on their own
// discard every character's notes. Copies each legacy value into the JSON
// field: JSON text is parsed, any other text is kept as a JSON string (the app
// reads both). A database where `notes_legacy` is already gone is left alone.
migrate((app) => {
  const collection = app.findCollectionByNameOrId("pbc_3298390430")
  if (!collection.fields.getByName("notes_legacy")) return
  const records = app.findAllRecords(collection)
  for (const record of records) {
    const legacy = record.getString("notes_legacy")
    if (!legacy.trim()) continue
    let value = legacy
    try { value = JSON.parse(legacy) } catch (_) { /* plain text stays a string */ }
    record.set("notes", value)
    app.saveNoValidate(record)
  }
}, (app) => {
  // Down: 1778523009's down restores the text column; nothing to undo here.
})
