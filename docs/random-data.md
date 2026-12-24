# Random test data

Use random data when a test must start fresh each time: a new sign-up email, a unique order reference, a password, a name for a form.

## The "Generate a value" step

Add the step **Generate a value**, choose what to make, and give it a name such as `newEmail`. Later steps use it as `{{newEmail}}`.

| Kind                             | Example                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| Username                         | `maya_chen482`                                                                          |
| Email address                    | `maya.chen.k3x9a@example.test` (the domain can be changed on the step)                  |
| Password                         | 12 characters with upper case, lower case, a digit and a symbol (length can be changed) |
| First name, last name, full name | realistic names                                                                         |
| Phone number                     | `202-555-0142` (a number reserved for fiction)                                          |
| Street address                   | `742 Evergreen Terrace, Springfield, IL 62704`                                          |
| Company name                     | realistic company names                                                                 |
| Unique id (UUID)                 | `3f1c…`                                                                                 |
| Number in a range                | smallest and largest number                                                             |
| Date                             | `2026-12-20`; earliest and latest day counted from today                                |
| Timestamp                        | the current time in milliseconds                                                        |
| Random text                      | letters and digits; length can be changed                                               |

The value stays the same for the whole run. Inside a **Repeat** block the step makes a new value on each round.

## Tokens in any text box

Instead of a step you can write a token where you type text, or press **Random value…** beside the box:

`{{random.email}}`, `{{random.username}}`, `{{random.password}}`, `{{random.password(16)}}`, `{{random.firstName}}`, `{{random.lastName}}`, `{{random.fullName}}`, `{{random.phone}}`, `{{random.address}}`, `{{random.company}}`, `{{random.uuid}}`, `{{random.number(1,100)}}`, `{{random.date}}`, `{{random.date(-30,30)}}`, `{{random.string(8)}}`, `{{timestamp}}`.

A token makes a new value each time it is read. When two steps need the same value, use a Generate a value step and `{{name}}`.

## Suite runs and data tables

- Values made by Generate a value steps carry on to later tests of the same suite run. Put the test that makes them first. With parallel runs on, a test may start before the value exists.
- A data table line may hold a token. Each row gets its own value.

## Reports and secrets

The run page shows a **Generated values** section. Passwords, and values named like a secret (password, secret, token, key), are shown as `••••` in the app, in logs and in reports. A suite run keeps secret values encrypted.

## Export

The exported Playwright project gets matching code. A small `random` helper is added to `support/flowtest.ts` and `@faker-js/faker` to its `package.json`, only when a test uses random data.

## For Claude

`get_test_format_guide` describes the step and the tokens, and `validate_test` explains a mistyped token.
