# Show what a change will do

Without this, the person confirms the values that will be sent, such as `itemId: sour` and `price: 9`. With a preview, they see the record by name, as it is now and as it will be:

```text
Change the selling price of an item at one site (shop.set_price)
Sourdough, North Street
Price: 8 → 9
siteId: north
itemId: sourdough
```

It needs no new endpoint. You name a lookup the business system already has, in `systems/<id>.yaml`:

```yaml
actions:
  get_price:
    operation: getPrice
    effect: read
    scopeParam: siteId
    response: { scopeField: siteId, fields: [itemName, siteName, price] }
  set_price:
    operation: setPrice
    effect: write
    inputs: [siteId, itemId, price]
    scopeParam: siteId
    preview:
      lookup: get_price
      with: { siteId: siteId, itemId: itemId }   # the lookup's input: this change's input
      title: [itemName, siteName]                # which record it is
      changes:
        Price: { now: price, after: price }      # label: the record's field, this change's input
```

Then give everyone who may make the change the lookup too, for the same scopes: `nate allow maria shop.get_price --scope north`. `nate check` says who is missing it. The lookup runs with that person's access. The model cannot use the lookup, or see what it returned, unless the assistant lists it under `actions`.

`nate connect` suggests these settings when it finds a lookup for the record. Check them, keep what staff should see, and copy them in.

## Other shapes

**The lookup returns a list.** Say which row: `find: { ref: bookingRef }` is the row's field and this change's input. Exactly one row must match, or nobody is asked.

**The change has one fixed result,** such as approving or cancelling: `Status: { now: status, becomes: approved }`. You are stating what the system will do, so make sure it does.

**The values are ids.** Name the read that lists them: `Shops: { now: shopIds, after: shopIds, names: { lookup: list_shops, id: id, name: name } }` shows `Shops: (none) → North, East`. `names` takes its own `with` when that read needs inputs.

**Something worth seeing that does not change,** such as how many items were counted: `Items: { now: itemCount }`. If it differs at the moment of sending, the change stops too.

## What Nate does with it

- Every value that will be sent is always shown, including inputs the preview does not mention.
- If the record cannot be found, read or shown in full, nobody is asked and nothing is sent.
- After the yes, Nate reads the record again. If anything shown is different, it sends nothing and the assistant offers to ask again. It is the same after a restart.
- The preview's text is kept in the conversation, like the rest of it. Receipts keep only a fingerprint, and the model never receives the text.
- If the reply to the change is lost, Nate looks once more and says whether the record shows the new values. That is a clue, not proof, so the change stays blocked until someone settles it with `nate resolve`, or [in your app](website.md#list-changes-and-settle-an-uncertain-one).
- Someone with `--direct` access is not asked, so they get no preview.

**A small gap remains** between that last read and the change. Only the business system can close it, by refusing a change to a record that has moved on. If an old value would be dangerous there, ask its owner for that.
