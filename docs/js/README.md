# Vendored libraries

The settings page loads only these local copies: nothing comes from a CDN.

| File | Package | npm integrity of the release tarball |
| --- | --- | --- |
| `ractive.min.js` | [ractive](https://www.npmjs.com/package/ractive) 1.4.4, `ractive.min.js` | `sha512-FFKmPox5nJQeBNPWLl2dsVC47z44O0NNx2vtGwjWYTtICIyVDyoKex8AAV99Cv07j6njFm3O70Pi96QxVu5rzA==` |
| `ractive-load.js` | [ractive-load](https://www.npmjs.com/package/ractive-load) 0.7.0, `dist/ractive-load.umd.js` | `sha512-7w8odXLy2GRlb8hXlrMAiHjslrjaIt+3UpmzvojNoKICFj9w3x5hmteSGLTxsIbbn6tVVoqPWA+L92ID1OR/Wg==` |
| `ractive-transitions-slide.js` | [ractive-transitions-slide](https://www.npmjs.com/package/ractive-transitions-slide) 0.4.0, `dist/ractive-transitions-slide.umd.js` | `sha512-SowkG9QRJpDyH6ypSpU/0HRQMx5XhCgjaHfOsZT7ShTdASKjaXfMuIvSApqiZCHXVVS30ATDOZlGD1vrfiQu3A==` |

Each file is the package's own build, unchanged except that the trailing
`//# sourceMappingURL=` comment is removed, as the source maps are not shipped.

To update one, download the release tarball from the npm registry, check it
against the `dist.integrity` npm lists for that version, copy the file in, and
update this table.
