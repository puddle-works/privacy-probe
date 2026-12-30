# ADR 0007: What counts as a type's describe, and how much one run can add to the result

Status: accepted (request #926)

## Context

The probe learns a type's methods from `swamp model type describe --json`. The
candidate's module is loaded in that process, so it can print too. Taking the
last object printed let a module print `{"methods":[...]}` from an `unload`
listener, after swamp's JSON (seen with real swamp): the probe said "no leaks
found" and never listed the hidden method.

What a candidate stores also decides how much the result holds. A marker as
the key at 9,000 nested levels gave 9,000 findings, each with a field path up
to 250 KB long: the result could not be written and the whole probe stopped.

## Decision

A type is described only when standard output is exactly one JSON object with
a `methods` list and nothing else, whitespace aside, up to 4 MiB. Real swamp
prints that: one pretty-printed object and a newline, nothing on standard
error (seen on the host with this repo's fixtures, swamp 20261230.122508.0,
`--json --no-telemetry --no-color`). Anything else "could not be described",
so the verdict is at best incomplete.

One run (a method's planted or failure run, or describing one type) lists at
most 200 findings and 200 places the sandbox key was seen. The rest are
counted by method in `findingsNotListed`, and the `found` answer says so. Each
name the candidate chose (field path, data name, file path, method) is redacted
in full, then cut to 300 characters with a `…`, so a cut never leaves part of
a marker. A name that would hold a marker once written as JSON becomes
`[withheld name]`. Names are redacted and cut as they are found. Every finding
uses up the run's 200, whatever its name became: one that only looks the same
as a listed one, because a name was cut, withheld or redacted, is counted, and
so is one that can't be recorded. Only the same finding seen again is not. Past
200, no field path is built, so time and memory stay bounded. A finding that
can't be recorded also makes its method not probed; the probe goes on.

## Consequences

- A module that prints anything on standard output as it loads, a harmless
  `console.log` included (seen on the host: it lands before swamp's JSON), is
  not described and its methods are not probed.
- A module that patches `JSON.stringify` (or similar) as it loads, or prints a
  describe of its own and exits before swamp prints, can still hide a method:
  the output is one well-formed object. The probe can't tell, and the method
  is listed nowhere.
- Findings that are counted but not listed may be leaks, even if the listed
  ones are all expected, so the verdict is then never "no leaks found".
- A cut name never matches an expected entry that names it, as other names
  can share its start: it is reported as a leak.
