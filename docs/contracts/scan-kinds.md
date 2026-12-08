# Scan kinds registry

`config.custom.scanKinds` is an array of registrations from plugins that own scan codes. Each provider adds its entry through `config.custom` while building the Payload config. The site can supply its own kinds through `scanPlugin({ kinds })`. Scan reads the site's kinds first, then the registry in array order.

## Entry shape

```ts
import type { Payload, PayloadRequest } from 'payload'

export type Req = Partial<PayloadRequest>
export type ID = string | number

export type ScanKind = {
  pattern: RegExp
  scopeOf?: (args: { code: string; req: Req; payload: Payload }) => Promise<ID | null>
  isStaff: (args: { user: Record<string, unknown>; scope: ID | null; req: Req; payload: Payload }) => Promise<boolean>
  resolve: (args: { code: string; user: Record<string, unknown>; staff: boolean; req: Req; payload: Payload }) => Promise<{ to: string } | null>
}

export type KindRegistration = { owner: string; kinds: Record<string, ScanKind> }
```

- `owner` labels the provider in errors. Scan converts it to a string and defaults to `a plugin` for a missing or null owner.
- `kinds` maps scan link kind names to their definitions. Scan reads its own enumerable string keys with `Object.entries`. The map's shape is unchecked.
- `pattern` must pass `instanceof RegExp`. Scan tests the trimmed code before calling `scopeOf` or `resolve`. It rejects trimmed codes longer than 200 characters.
- `scopeOf` is optional. It returns the site or scope the code belongs to, or `null` when there is no such code. When it is set, a `null` scope means the person is not staff for that code, and staff status is asked for that scope. Without it, staff in any scope count as staff for the code. An error it throws is not caught on its own, so the lookup ends with the same quiet `nothingHere` answer as a code that does not exist.
- `isStaff` must be a function. A null scope asks about staff status in any scope. Only a result of `true` counts. A thrown error counts as false.
- `resolve` must be a function. It receives the staff decision for the code. Return `null` when there is nowhere to send the user. Scan accepts a string `to` only if it starts with `/` and resolves to the same origin.

Callback signatures and promise return types are unchecked when Scan reads the registry. Validation ignores extra fields.

## Validation

Kind names must match `/^[a-z][a-z0-9-]{0,15}$/`. A missing or non-array registry is silently ignored. Null array entries and entries with missing or null `kinds` contribute nothing.

A duplicate kind normally throws an error naming both providers. This applies even if both entries have the same owner. The check tests whether the previously stored owner string is truthy. An empty owner string lets a later valid definition replace the earlier one. The owner lookup also sees inherited object properties, so `constructor` is rejected as a duplicate on its first registration.

An invalid name or definition throws an error and stops that registry read. During initialization this stops startup.

## When Scan reads the registry

Scan checks the registry in its Payload `onInit` wrapper before calling the hook it wrapped. Providers can register before or after Scan during plugin configuration. Registration in the wrapped hook misses the initial check.

Every call to `kindsOf(payload)` rebuilds the map. Scan reads it during signed-in lookups after the rate limit check. Refusal handling also reads it to label the kind, even for signed-out scans. A registry error during lookup produces `nothingHere`. Refusal handling swallows registry errors and keeps the original answer.

## Example

A plugin config function can append its entry like this.

```ts
return {
  ...config,
  custom: {
    ...config.custom,
    scanKinds: [
      ...(config.custom?.scanKinds ?? []),
      {
        owner: 'help-plugin',
        kinds: {
          help: {
            pattern: /^help$/,
            isStaff: async () => false,
            resolve: async () => ({ to: '/help' }),
          },
        },
      },
    ],
  },
}
```
