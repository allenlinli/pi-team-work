# pi-team-work

[English](README.md)

換一台機器，也能從上一個 session 停下的地方接手一張工單。
pi-team-work 給你的 [pi](https://pi.dev) agent 一個工具 `team_work`，透過 [ttt（team-toon-tack）](https://github.com/wayne930242/team-toon-tack) 開始、交接、接手與關閉工單。
紀錄留在工單上：誰拿著它，以及一則交接留言，寫著已推上去的 head、審查結果、測試紀錄、卡住的事和下一步。
新的 session 只需要工單和一份 clone，不需要第一個 session 的 `.ttt` 快取、對話紀錄或 subagent 看板。

```bash
npm i -g team-toon-tack@^3.18.0   # ttt 3.18.0 以上
pi install npm:pi-team-work
```

ttt 支援的來源都能用：GitHub 與 GitLab issue、Linear、Trello，以及 ttt 的本機看板。
在有 ttt 工作區（`ttt init`）的資料夾裡、工單所屬 repository 的 clone 中執行 pi。`ttt init` 後請執行 `ttt sync`，讓工作區在第一次認領工單前取得週期資料。

## 動作

| 動作 | 做什麼 | 絕不做什麼 |
| --- | --- | --- |
| `start` | 從來源讀取工單和最新一則交接，再用 `ttt claim` 認領（可以順便放進工作單）。回傳一份 todo 種子，由 agent 自己加入。 | 自己寫 todo，或重試被拒的認領。 |
| `handoff` | 讓 ttt 組出並查核交接留言，給你看，你確認後才貼出。 | 沒有你的同意就貼出。沒有 UI 時只回傳預覽，什麼都不貼。 |
| `pickup` | 讀取最新一則交接，fetch 它的分支，說明交接裡的 head 和審查過的 head 是否仍是 `origin/<branch>`，或之後多了幾個 commit。 | 認領、留言或寫入工單系統。 |
| `close` | 本機工作單裡的工單用 `ttt order close --merged <sha>` 關閉，而且只能從負責寫這張工作單的那一份執行。獨立工單用 `ttt done -m <message>` 關閉。 | 從已經把工作單交出去的那一份關閉工作單裡的工單。 |

用 `start` 的結果建立 todo 時，把種子裡的 `metadata` 原樣傳給 `todo create`。有 `metadata.ticket` 就表示這筆 todo 綁定工單，值是 ttt 回傳的工單編號。若 ttt 提供追蹤系統名稱，會一併寫入 `metadata.ticketSource`。標題只供閱讀，工具不應依賴它的格式。

## 交接

agent 在工單完成前停下時，會帶著這個 session 查證過的東西呼叫 `handoff`：

~~~text
 Post this handoff to SKALD-42?

 Handoff of SKALD-42 by wayne930242 (feat/skald-42 @ 2b3c4d5e6f70)

 Next: Merge once the pull request is approved
 Blockers: none

 ```toon ttt-handoff
 ticket: SKALD-42
 by: wayne930242
 branch: feat/skald-42
 head: 2b3c4d5e...
 reviewed_head: 2b3c4d5e...
 review: P0/P1=0
 tests[1]{command,sha,result}:
   bun test tests/unit/lib,2b3c4d5e...,pass
 next: Merge once the pull request is approved
 ```
~~~

你看到之前，ttt 已經查過每一個值：head 是 fetch 之後的 `origin/<branch>`，審查過的 head 和每一筆測試都落在這個 head 或更早的 commit 上，pull request 開在這個分支上且仍未關閉，工作單確實拿著這張工單。
查不過的值會被拒絕，不會當成「據報」貼出去。
貼出去的就是你看到的那一則：留言和預覽不同時，ttt 拒絕貼出。
同一張工單、同一個 head、同一個下一步只會貼一次。
帶 `release: true` 時，貼出前先拿掉你的指派和 In Progress 標籤，讓別人可以認領。

下一個 session 只信任留言作者就是區塊裡 `by` 的交接區塊，所以別人貼進留言的區塊會被忽略。

## 誰關工單

- 工作單（一批 train）裡的工單，合併之後由工作單目前的寫入者關閉，通常是 integrator。
- 獨立工單由主 agent 關閉。
- todo 面板和 subagent 看板從不關工單。

## 從結構上防呆

- 套件只註冊一個工具，不註冊任何事件處理器，所以 todo 重播、壓縮或 session 事件都貼不出任何東西。
- 只有 `handoff` 會寫留言，而且必須在同一次呼叫裡 `ctx.ui.confirm` 回傳同意之後。
- 所有工單讀寫都經過 ttt；套件不呼叫 GitHub、GitLab、Linear 或 Trello 的 API。它唯一另外執行的指令，是 `pickup` 對單一分支做 `git fetch`。
- 不需要 sb subagent host，也不需要任何 `PI_SUBAGENT_*` 變數。
- 每個 session 對每個工作區只檢查一次 `ttt capabilities --toon`，ttt 太舊就拒絕，並寫明需要的版本和升級指令。

## 設定

- `TTT_BIN`：要執行的 ttt；預設是 `PATH` 上的 `ttt`。

套件附帶的 `team-work` skill 告訴 agent 每個動作什麼時候用、交接可以放哪些證據，以及每一種拒絕該怎麼處理。

## 授權

MIT
