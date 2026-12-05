Roadmap votes for items that were taken off a roadmap are only cleaned up by chance: casting a vote sometimes prunes them, at random. Make it dependable.

Replace the random pruning with timed work named `votes sweep` that runs once a day. For every site that has votes, it forgets the votes on items that are no longer on the site's published roadmap. Votes on an item merged into another item still count toward it, so keep those.

Add tests for it. When you're done, the change should pass typecheck, lint and the server's unit tests. Don't commit.
