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
設定時建立標籤、設定 Trello，以及 `labels` 動作，需要 ttt 3.20.0 以上；其餘功能 3.18.0 就能用。

## 替專案設定工單管理

不必自己跑 `ttt init`。
在沒有 ttt 工作區、也還沒記錄過決定的專案裡，agent 會用它的提問工具問你一次，要不要管工單：

- 外部工單系統：這個 repo 遠端的 GitHub 或 GitLab issue、Linear，或 Trello；
- ttt 的本機看板，即使一個人開發也建議至少用這個：不用帳號，工單留在 `.ttt/local`；
- 不要。

你的回答會記下來，之後的 session 不會再問。
每個專案一筆紀錄，存在 `~/.pi/agent/team-work/projects.json`（有設 `$PI_CODING_AGENT_DIR` 時就在那底下）。檔案權限 0600，放在 repository 之外，所以回答「不要」不會在 repo 裡留下任何東西。
同一份 clone 的子資料夾，以及 git 登記在這份 clone 底下的 worktree，共用主 checkout 的決定。checkout 指的是 session 資料夾往上、實際放著 `.git` 的那個資料夾。setup 會雙向核對 worktree 登記，核對不過的 checkout 各自保有自己的決定。git 回報的最上層資料夾若不是它（例如被 `core.worktree` 改到別處），setup 會拒絕。
資料夾裡已經有有效的 `.ttt/`，不論有沒有紀錄，都算已設定。在 ttt 3.21，`.ttt/` 裡只有共用 `project.toon` 的 clone 也算。
想改變主意，就再跑一次 setup，或用 `forget` 清掉這筆決定。

setup 在 checkout 的最上層資料夾以非互動模式執行 `ttt init`。
工作區寫在 ttt 自己會放的地方：有設 `$TOON_DIR` 或 `$LINEAR_TOON_DIR` 就用它，並以 session 資料夾為基準解析；否則是 checkout 裡的 `.ttt`。確認畫面會顯示這個絕對路徑，覆寫檢查、執行、紀錄、狀態列和之後每一次 ttt 呼叫都用同一個路徑。
執行前會跳出對話框，列出每一個選項：來源、repo、使用者、標籤和驗證方式。
setup 從 `ttt --version` 得知安裝的 ttt 支援哪些功能；每個版本都在取鎖、載入 `.env` 或準備 Linear OAuth 之前就回答這個指令。在你確認之前，其他會執行的只有 `ttt config paths`（3.21 起，離線）、forge 的標籤清單，以及 Trello 的唯讀解析。
每個值都先去掉頭尾空白再檢查。以 `-` 開頭或含控制字元的值會被拒絕，而且不複述。ttt（以及 gh、glab）拿到的每個值都是單一的 `--flag=value` 參數，所以沒有任何值會變成另一個旗標。
你確認了才執行。沒有 UI 時只回傳預覽，什麼都不跑。
用 ttt 3.21 以上時，對話框還會顯示個人設定放在哪裡（使用者設定資料夾，例如 `~/.config/ttt/projects/<hash>/`），以及專案設定要不要共用。共用會寫出 `.ttt/project.toon`，讓團隊提交進 repo。預設不共用，要共用得明說（`shareProject: true`），而 setup 一律明確傳 `--share-project` 或 `--no-share-project`。已經共用的專案維持共用：ttt 無法取消共用，所以在這種專案裡 setup 會拒絕 `shareProject: false`。

如果 clone 下來的 repo 裡，團隊已經共用了 `.ttt/project.toon`，agent 只會提議設定你的個人部分，不走完整流程：來源、目標和標籤都是團隊的。這時 setup 不必給來源或標籤，它執行 ttt 的個人 init，只帶你的使用者和驗證方式（`tokenEnv` 檢查和完整流程一樣），再加上共用的目標，讓 ttt 記下這是你確認過的。它不傳任何標籤、key 或共用旗標。執行前，對話框會顯示共用的目標，以及確認之後你的憑證會送往哪個主機。ttt 會拒絕的 `project.toon`，這裡也拒絕。Trello 需要 `user`（成員），ttt 只接受完全相符的成員，否則拒絕。共用的 Linear 團隊或 Trello 看板需要 ttt 3.21.1 以上，因為 3.21.0 不會拿它們跟你確認的目標比對；GitHub 或 GitLab 目標只需 3.21.0。Linear 或 Trello 設定加上 `shareProject: true` 時，同樣要 3.21.1：執行前若出現 `project.toon`，這次 init 就會變成個人 init。這種 Linear 設定還必須給 `team`，並顯示在確認畫面上，讓 ttt 有團隊可以比對。
setup 只讀一次 `.ttt/project.toon`，由這一次讀到的內容決定要走個人設定還是共用選擇。ttt 執行前會再讀一次；如果你確認期間檔案出現、改動或消失，就什麼都不跑，並請你重新執行 setup。
參數裡從不放 token：token 驗證只傳變數名稱，Linear 和 Trello 的金鑰從環境變數讀。
變數名稱的檢查和 ttt 一樣嚴格，而且必須是 pi 環境裡已經設定的變數。輸入和某個憑證變數的值相同時會被拒絕。拒絕訊息從不複述輸入，只列出已經設定的 token 變數名稱。
Trello 要指定看板和成員。確認之前，setup 會先透過 ttt（`ttt init --resolve`）找出兩者並顯示它們的 id。找不到的名稱直接拒絕，絕不退回第一個看板或成員。之後 init 以確認過的 id（`--team-id`、`--user-id`）執行，所以確認之後看板改名，也改變不了設定的是哪一個。
`ttt init` 之後，setup 會問 ttt 檔案落在哪裡，並檢查 checkout 裡的 ttt 檔案都被 git 忽略：個人設定、任何 `.env`、快取和 cycle，專案沒有共用時還包括 `.ttt/project.toon`。共用的 `project.toon` 可以提交。紀錄會存下工作區資料夾；用 ttt 3.21 時也存下個人設定資料夾。

在 GitHub 和 GitLab 上，認領和送審需要 In Progress 與 In Review 兩個標籤。
第一次呼叫 setup 什麼都不跑，只列出 repo 現有的標籤。agent 會照 repo 原本的命名方式提議新名稱，必要時附上顏色，例如在 `type: bug` 旁邊提議 `status: in progress`。
每個狀態由你決定要綁定現有標籤，還是建立提議的新標籤，名稱也可以改。
建立標籤透過 `ttt init --create-labels`；套件自己從不建立標籤。

## 狀態列

每次執行前，系統提示詞會帶上一行 ttt 狀態，pi 的頁尾也會顯示同一行：

```text
ttt: github wayne930242/skald · you: wayne930242 · in progress: 2 (SKALD-29, SKALD-30) · labels ok
ttt: local board MP · you: weihung · in progress: none
ttt: not set up (declined 2026-11-30)
ttt: undecided
```

這一行只從本機檔案和決定紀錄組出來，不連網路。ttt 3.21 把檔案拆開放：`.ttt/project.toon`（共用時）、`cache.toon` 和 `cycle.toon` 留在 repo，你的 `config.toon` 和 `local.toon` 放在使用者設定資料夾。套件透過 `ttt config paths --json` 得知它們的位置，這個指令只讀本機檔案，而且只在 `ttt --version` 回報 3.21 以上時才問。這兩個指令每個資料夾只跑一次，絕不每回合都跑。只有下列任一項改變時才再跑：工作區、ttt 執行檔（換了一個，或同一個升級了）、`TOON_DIR`、`TTT_CONFIG_HOME`，或 `.ttt` 與個人資料夾裡決定檔案配置的檔案。跑過的 setup 也會清掉先前記下的結果。沒有 `.ttt` 的資料夾，狀態列從不執行 ttt。較舊的 ttt，或還是舊配置的工作區，直接讀 `.ttt/`。
讀到共用專案、卻缺個人設定時，會顯示 `you: not set up (run ttt init)`。內容變了，pi 才更新提示詞。
subagent 不會拿到狀態列，也從不被問。非互動執行會拿到狀態列，但從不被問。

## 動作

| 動作 | 做什麼 | 絕不做什麼 |
| --- | --- | --- |
| `start` | 從來源讀取工單和最新一則交接，再用 `ttt claim` 認領（可以順便放進工作單）。回傳一份 todo 種子，由 agent 自己加入。 | 自己寫 todo，或重試被拒的認領。 |
| `handoff` | 讓 ttt 組出並查核交接留言，給你看，你確認後才貼出。 | 沒有你的同意就貼出。沒有 UI 時只回傳預覽，什麼都不貼。 |
| `pickup` | 讀取最新一則交接，fetch 它的分支，說明交接裡的 head 和審查過的 head 是否仍是 `origin/<branch>`，或之後多了幾個 commit。 | 認領、留言或寫入工單系統。 |
| `close` | 本機工作單裡的工單用 `ttt order close --merged <sha>` 關閉，而且只能從負責寫這張工作單的那一份執行。獨立工單用 `ttt done -m <message>` 關閉。 | 從已經把工作單交出去的那一份關閉工作單裡的工單。 |
| `setup` | 你確認選項後，用 `ttt init` 替專案設定你選的來源，並記下決定。在 GitHub、GitLab 上，第一次呼叫會列出 repo 的標籤，讓你綁定或建立。 | 沒有你的同意就執行、自己建立標籤，或接收 token 值。 |
| `decline` | 記下這個專案不要工單管理。 | 刪除已經存在的 `.ttt`。 |
| `forget` | 清掉這個專案的決定，下一個 session 會再問。 | 動到 `.ttt`。 |
| `labels` | 列出工作區在 GitHub 或 GitLab 上的標籤，或建立、修改、綁定一個標籤（`ttt label`）。 | 沒有你的同意就寫入。 |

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

- 套件只註冊一個工具和一個事件處理器 `before_agent_start`。這個處理器只讀本機檔案和 git，從不執行 ttt，也不寫任何東西，所以 todo 重播、壓縮或 session 事件都貼不出任何東西。
- 只有 `handoff` 會寫留言，而且必須在同一次呼叫裡 `ctx.ui.confirm` 回傳同意之後。`setup` 和 `labels` 的寫入，同樣要在同一次呼叫裡得到同意才執行。
- 所有工單寫入都經過 ttt；套件不呼叫 GitHub、GitLab、Linear 或 Trello 的 API。它另外執行的指令都只讀不寫：`pickup` 對單一分支做 `git fetch`，以及工作區還不存在時，setup 為了列出 repo 的標籤而跑的 `gh label list` 或 `glab label list`。
- 不需要 sb subagent host，也不需要任何 `PI_SUBAGENT_*` 變數。
- 每個 session 對每個工作區只檢查一次 `ttt capabilities --toon`，ttt 太舊就拒絕，並寫明需要的版本和升級指令。

## 設定

- `TTT_BIN`：要執行的 ttt；預設是 `PATH` 上的 `ttt`。
- `PI_CODING_AGENT_DIR`：決定紀錄（`team-work/projects.json`）放的地方；預設是 `~/.pi/agent`。

套件附帶的 `team-work` skill 告訴 agent 每個動作什麼時候用、交接可以放哪些證據，以及每一種拒絕該怎麼處理。

## 授權

MIT
