# Genie update · Multi-step cart edits and live progress

**Change from `3b76b14` to `221cd7b`.** Previously, Genie could ask you to split a removal and an addition into two messages. Now it can plan both together, check the full change before saving, and show progress as it works. **Green** highlights the new behavior.

## 1. One request, one cart update

> “Scratch the rice — two of the ₹272 dal would be better.”

```mermaid
flowchart TD
    A["One message asking for a swap"] --> B["planTurn builds an ordered plan of 1–10 tasks"]
    B --> C["executeEdits checks the rice in your cart"]
    C --> D["Read the same restaurant's menu and match the dal"]
    D --> E{"Can Genie resolve the replacement?"}
    E -->|Unavailable| F["Stop and leave the rice in the cart"]
    E -->|Ambiguous| G["Save pendingPlan and ask which dal"]
    G --> H{"Reply matches a choice and cart revision?"}
    H -->|Yes| I["Resume the saved swap"]
    H -->|No| J["Ask again without changing the cart"]
    E -->|Yes| K["Stage rice = 0 and dal = 2 in memory"]
    I --> K
    K --> L{"Does the full edit fit the price cap?"}
    L -->|No| M["Pause and ask about the limit"]
    L -->|Yes| N["One set_cart_items call saves both changes together"]
    N -->|Accepted| P["Preview ₹544 and wait for approval"]
    N -->|Rejected| F
    classDef added fill:#dcfce7,stroke:#15803d,color:#14532d
    class B,C,D,E,F,G,H,I,J,K,L,M,N added
```

The key change is **when the rice disappears**. Genie calculates both quantities first. The existing `set_cart_items` tool now accepts zero to remove a line, so the whole swap succeeds or fails together. A successful swap still needs a separate checkout approval.

[Planner](lib/planner.ts) · [Edit executor](lib/edit-plan.ts) · [Batch cart write](lib/commerce.ts#L665) · [Swap test](tests/tasks.test.ts#L320)

## 2. How the new Tasks panel follows that swap

```mermaid
sequenceDiagram
    participant G as Genie
    participant T as Tasks panel
    participant M as MCP tools
    participant S as Saved turn
    rect rgb(220, 252, 231)
        G-->>T: Show four pending tasks
        G-->>T: 1. Check rice to remove
        Note over G,T: Local check only. Rice is still in the cart.
        G-->>T: 2. Find two portions of dal
    end
    G->>M: get_menu
    M-->>G: Matching dal costs ₹272 each
    alt Replacement is clear
        G-->>T: 3. Save cart changes
        G->>M: set_cart_items
        M-->>G: Updated cart with two dal
        G-->>T: 4. Review the updated order
        G->>M: preview_order
        M-->>G: ₹544 preview
        G-->>T: 4 of 4 done
    else Several variants match
        G-->>T: Pause task 2 and leave tasks 3 and 4 pending
        G->>S: Save the plan and choices for the reply
    end
    rect rgb(220, 252, 231)
        G->>S: Save checklist with the answer
        S-->>T: Restore task progress on reload
    end
```

**Four tasks, three MCP calls.** The checklist includes local checks as well as tool calls. Genie streams each change through the chat response. The browser shows the checklist above Activity and reloads saved progress from `/api/state`. “4 of 4 done” means the new cart is ready for review. No order has been placed.

[Checklist events](lib/tasks.ts) · [Saved progress](lib/turn.ts) · [Tasks panel](app/task-checklist.tsx) · [Clarification test](tests/tasks.test.ts#L365)
