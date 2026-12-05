Roadmap site owners want to start the vote count over on one idea.

Add an API route `DELETE /api/sites/:id/votes/:item` for the owner of the site. It removes every vote on that roadmap item (the item key, as the votes route reports it) and answers `{ "removed": <number of votes removed> }`, which is `{ "removed": 0 }` when nobody voted for it. Anyone who isn't the site's owner must be refused the same way as on the site's other routes.

Add tests for it. When you're done, the change should pass typecheck, lint and the server's unit tests. Don't commit.
