# Intent

This project is an AI harness that sits between an LLM wrapper and Wikipedia. It is for learning new topics or reviewing non-fiction interests.

A reader searches a term and gets a generated page that answers it, like an LLM prompt and response. The page automatically includes links for interesting terms. The reader can also select arbitrary text and treat that selection as a link. Clicking one of those links, or using a selection as a link, opens a new page, like following a Wikipedia link.

Each new page is a fresh model response. It receives the titles of the pages already visited, not the full text of earlier pages.

Back and forward buttons, and mobile swipe back, keep page history. Going back or forward restores the exact page content and the same scroll position. Pages that have already been opened are not regenerated.

The work is local for now. This file does not ask for a push to the remote repository.
