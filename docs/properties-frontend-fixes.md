# Properties: Frontend Fixes

Changes the frontend needs to make for the admin property screens.

## 1. Add New Property: send `isPublished` from Save as Draft and Save & Publish

**Endpoint:** `POST /api/v1/admin/properties` (multipart form data)

**Problem:** the form doesn't send an `isPublished` field. When it's missing, the backend saves
the property as a draft. Right now **Save & Publish creates a draft**, and nothing shows an
error.

**Fix:** both buttons can post the same form, with one extra field:

| Button         | Add to the form data                    |
| -------------- | --------------------------------------- |
| Save as Draft  | `formData.append("isPublished", "false")` |
| Save & Publish | `formData.append("isPublished", "true")`  |

**How to check:** after Save & Publish, the response (and `GET /api/v1/admin/properties/:id`)
should have `"isPublished": true`.

### Related: changing the status later

- **Publish or unpublish an existing property:** `PATCH /api/v1/admin/properties/:id/publish`
  with a JSON body `{ "isPublished": true }` or `{ "isPublished": false }`. This endpoint takes
  a real boolean in JSON, not a form string.
- **Edit Property** (`PATCH /api/v1/admin/properties/:id`) also accepts `isPublished` in its
  form data. If the field is left out, the property's status doesn't change.

## 2. Add/Edit Property: send the cover photo in the `coverImage` field

**Endpoints:** `POST /api/v1/admin/properties` and `PATCH /api/v1/admin/properties/:id`
(multipart form data)

**Problem:** the cover photo is sent in the `images` field. The backend treats `images` as the
property's other photos, so the property is saved with `"coverImageUrl": null` and the cover
shows up in `imageUrls` instead.

**Fix:** send each photo in the field for its role:

| Photo               | Form field   | Limit                         |
| ------------------- | ------------ | ----------------------------- |
| Cover photo         | `coverImage` | 1 file                        |
| Other photos        | `images`     | Up to 4 files (repeat the field) |

```js
formData.append("coverImage", coverFile);
otherFiles.forEach((file) => formData.append("images", file));
```

Both fields take PNG or JPEG, up to 5 MB per file.

**How to check:** the response's `coverImageUrl` is set, and `imageUrls` contains only the
other photos.

## 3. Show the price from `price.amount`

**Problem:** the property price isn't displayed, because the frontend is reading it from the
wrong field in this screen, https://bonafide-app-chi.vercel.app/admin/properties/cmxyqvxd2000011k4o6ypzzok (admin screen). Every property response returns the price as an object:

```json
"price": {
  "amount": 100000000,
  "currency": "NGN"
}
```

**Fix:** read `property.price.amount` for the number and `property.price.currency` for the
currency. `price` is an object, not a number. There is no `priceAmount` field in responses.
`priceAmount` is only a name the Add/Edit form can use when sending the price.

```js
const formatted = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: property.price.currency,
  maximumFractionDigits: 0,
}).format(property.price.amount); // "₦100,000,000"
```

`amount` is in whole naira. Don't divide it by 100.

**Affected responses** (all use the same property shape):

- `GET /api/v1/admin/properties` (list)
- `GET /api/v1/admin/properties/:id`
- `POST /api/v1/admin/properties` and `PATCH /api/v1/admin/properties/:id`
- `GET /api/v1/admin/agents/:id` (`assignedProperties`)
- `GET /api/v1/client/properties` and `GET /api/v1/client/properties/:id`
