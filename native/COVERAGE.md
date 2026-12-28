# What is tested, from each way in

One row for each way into the native Home. All of it ran on a Mac with a made-up TV: nothing here is a result from a real one. `node tests/coverage.mjs` checks that every test named below exists and that every action of the toolbar has a row.

"Compared" means that `tests/steps.rs` plays the same steps through Classic's own scripts in five languages and finds the same menus, messages, settings and requests. "Keys" means `every_way_in_leads_back_to_where_it_began`: an ordinary start against the real service code, arrows, OK and Back only.

## Ways in

| Way in | What is seen | Service | When that fails | Tests |
|---|---|---|---|---|
| Start of Home | Dock, clock and toolbar, focus on the first app | `GET /api/apps` | What was kept is drawn, with more tries. Dock apps open through LG's own launcher | `the_first_inventory_puts_the_focus_on_the_dock` `a_button_chosen_before_the_first_apps_is_still_the_one_ok_presses` `the_focus_waits_for_the_service_and_ok_starts_what_it_shows` `atomic_cache_keeps_display_and_thumbnails_together` `without_the_service_the_apps_still_open` `no_retry_storm_if_service_never_answers` |
| OK on an app | The app opens, its tile shows it | `POST /api/launch` | "Could not open" or "Could not confirm launch of", never a second start | `a_launch_is_never_repeated_and_the_feedback_matches_the_receipt` `a_doubled_press_opens_an_app_once` |
| OK held on an app | Its options: move, dock, hide, icon and name, uninstall | Settings in Home's own profile, `POST /api/uninstall` | "Could not uninstall", the app stays | `app_options_match_classic` `uninstalling_is_confirmed_and_protected` `a_held_press_shows_the_options_and_opens_nothing` keys |
| Number and colour keys | The dock app with that number opens | `POST /api/launch` | As with OK | `number_and_colour_keys_open_dock_apps` |
| Down from the dock | The grid of all apps | None | None needed | `an_app_in_the_open_grid_starts` `back_closes_an_open_grid_only_where_it_covers_the_dock` |
| Pointer and wheel | The focus follows, a click opens | As with OK | As with OK | `the_pointer_and_the_arrows_hand_over` `a_notch_of_the_wheel_is_one_step` |
| Button `find` | The search over Home | `POST /api/launch` with `fromFind` | "Could not open" | `find_matches_classic_key_by_key` `results_match_classic_in_every_language` keys |
| Button `inputs` | The list of inputs | `POST /api/inputs` | "Could not read the inputs" | `inputs_match_classic` `a_late_or_second_reading_of_the_inputs_opens_nothing` keys |
| Button `switch` | Classic's overlay over Home | `POST /api/switch/open` | "Switch is unavailable" | `the_overlay_takes_the_remote_and_gives_it_back` keys |
| Button `quick` | Classic's panel over Home | `POST /api/quick` | "Quick settings are not available" | `the_quick_panel_opens_over_home_and_warns_before_the_tv_sleeps` `quick_settings_and_remote_buttons_match_classic` keys |
| Button `house` | The At home panel over Home. Offered once something was chosen on a paired device | `POST /api/house` | "At home is not available" | `a_button_for_the_house_is_offered_once_something_was_chosen` `tools/house-check.mjs` |
| Button `live`, the Guide button | The Live TV app, with the guide when asked | `POST /api/launch` | "Could not open Live TV". Switched off: no tile, and nothing starts | `live_tv_opens_in_its_own_app_unless_it_is_switched_off` `tests/live.mjs` |
| Button `vpn` | On or off, or the menu to add a server | `/api/vpn` and the paths below it | "Could not change the VPN" | `the_vpn_matches_classic` `a_vpn_server_is_added_used_paused_and_removed` |
| Button `actions` | The list of actions, the steps before one that asks | `/api/native/actions` | "Actions are not available" | `a_sensitive_action_shows_its_steps_and_a_preview_sends_nothing` `a_yes_counts_for_the_steps_that_were_on_the_screen` keys |
| Button `act.<id>` | One named action: runs at once, or its steps and a question. Offered by name, hidden once the action was removed | `/api/native/actions` | "Could not run it" | `a_named_action_has_a_button_of_its_own` |
| Button `dashboard` | The widgets | `/api/native/widgets` | Each widget says so itself | `every_way_out_of_the_dashboard_ends_on_home` `data_is_asked_only_for_the_widgets_of_an_open_dashboard` keys |
| Button `lghome` | LG Home, Luma, Home Chooser | `POST /api/launch` | Through LG's own launcher | `another_home_can_be_reached_without_the_service` `visits_to_another_home_never_change_the_chosen_one` |
| Button `poweroff` | A question first | `POST /api/power/off` | "Could not power off" | `toolbar_and_customise_match_classic` |
| A button of one's own | The app opens | `POST /api/launch` | As with OK | `toolbar_and_customise_match_classic` `holding_ok_on_a_button_removes_it` |
| Customise | Order, designs, clock, city, buttons, hidden apps, Home | Settings in Home's own profile | "Could not save settings", kept on the TV and sent again | `toolbar_and_customise_match_classic` `save_feedback_waits_for_the_current_edit_and_recovers_after_a_refusal` keys |
| Customise without apps or service | The other Homes | None | Through LG's own launcher | `a_tv_without_apps_or_service_can_be_left` |
| Customise > Earlier settings | The copies with their dates | `/api/native/copies` | "Could not read the earlier settings" | `an_open_list_follows_what_the_service_offers` keys |
| Customise > Status and copies | Whether the service answers, what is saved, the copies and what one would change | `GET /api/native/copies`, only reading | "Not answering", "unknown", "not up to date"; "This copy is no longer there", "This copy cannot be read" | `status_and_copies_only_reads` `status_follows_a_save_that_stops_halfway` `an_older_service_says_less_about_the_copies` `it_says_what_is_known_and_what_is_not` `a_copy_that_is_gone_damaged_or_the_same` keys |
| Customise > Guest Wi-Fi | The code to scan | `POST /api/native/guest` | "Could not read the guest Wi-Fi" | `the_guest_wifi_is_shown_only_when_asked_and_kept_nowhere_else` `a_restarted_service_holds_preview_until_home_confirms_a_removed_network` keys |
| Remote buttons | Taught buttons, pressed twice or held | `/api/remap` `/api/presses` | "Could not read the remote buttons" | `a_button_is_taught_through_the_app_it_still_opens` `quick_settings_and_remote_buttons_match_classic` `tools/test/presses.test.js` |
| Back on Home | The running apps, to open or close | `/api/running` `/api/running/close` | "Could not read the running apps", "Could not close" | `running_apps_and_starts_with_a_request_match_classic` `back_lists_and_closes_only_the_apps_a_person_opened` |
| 0 three times | The System panel | `/api/system` | It says so in the panel | `the_system_panel_matches_classic` |
| Home | The dock, nothing open | None | None needed | `home_again_and_again_stays_on_the_dock` |
| Back from an input or AirPlay | The place it was left at | `GET /api/apps` | What was there stays | `an_input_and_airplay_give_the_place_back` `suspension_releases_inputs_and_long_polls_and_resume_reads_again` |
| A start with a request | Find, Inputs, Live TV or the guide | `GET /api/native/wait` | Home opens as usual | `a_start_with_a_request_reaches_home` |
| A paired phone | Keys, text in Find, a preview of settings | `GET /api/phone/wait` `GET /api/native/wait` | Home works without it | `a_paired_phone_moves_home_and_types_in_find` `a_paired_device_shows_a_preview_and_saves` |

## How it looks

| What | Checked in | Tool |
|---|---|---|
| Overlap, cut text and contrast | 2602 views: Home, dock, grid, toolbar, menus, designs, Find, Remote buttons with a lesson and its result, System, Dashboard, Actions, weather, Status and copies and the idle screen in every design, most of them again with everything that is easier to see, and more languages and names | `tools/matrix.mjs` |
| Repeat, likeness to Classic, readable text, reaction to keys | 21 cases, 4 views each | `tools/parity.py` |
| Focus of the first and second dock item against Classic | 15 designs | `tools/designs.py` |
| Languages against Classic | Six locales: short names on Lin, long ones on Calm. De-CH with long names on Paysage, Verre and Aurore | `tools/languages.py` |

## What is not covered

- **Not every combination.** `parity.py` compares Verre, Éditorial, Aurore, Calm and Original with Classic in fr-FR only, long names and other scripts in de-DE on Paysage and Lin only. The matrix shows every view of the six locales on Paysage and Lin only, and Home with short, long and accented names in all of them on every design.
- **The keys test** starts on one design, in one language, with one inventory. It does not go through VPN, Remote buttons, the System panel, Power off and the designs: those have their own rows above, without the check that the focus comes back.
- **Pointer and wheel** are tested on Home, in a menu and in Find, not in the Remote buttons screen or on the Dashboard.
- **Two features at once** (a phone preview during a lesson of the remote, a VPN change during an action) are tested only where a test above names them.
- **Guest Wi-Fi** has no picture in the matrix: Home saves none of a screen with a password, not even with a made-up one. Its code is compared with another encoder and its place in the frame is tested, how it looks in each design is not.
- **Overlays.** Switch and Quick settings are tested up to the request and the return. What they draw is Classic's and has its own checks (`tools/test/picker.test.js`, `tools/switch-check.mjs`).
- **Only on a TV:** real pointer events, AirPlay, HDMI, the video decoder, the order in which LG hides and shows apps, speed, memory, power-off and the microphone. These are the H steps, and all are open.

## Where it differs from Classic on purpose

| Difference | Why |
|---|---|
| Pressing OK again on an app that is already opening does nothing | One press, one start |
| Pinned inputs belong to this Home's own settings | Classic keeps its own |
| An input opened from its options counts as the last one used | The same as with OK |
| An answer that arrives after Home was left opens nothing | Nothing may appear over another app |
| The favourite channels over the dock are only in Classic | They are in Live TV itself, in its list of channels |
| Live TV keeps its own picture and name in the dock. Classic calls it IPTV when no other app has that name | It is an app of its own |
| Live TV is an app of its own, in dark colours, with its own last channel | Only a page gets the TV's player. Favourites and recent channels stay shared |
| Settings are kept apart from Classic's | Going back finds Classic as it was |
| Actions, Dashboard, Guest Wi-Fi, Earlier settings and own pictures are not in Classic | Each appears only when the service offers it, the Dashboard only when turned on |
| The large name starts lower in Original, Still, Midnight, OLED, Warm, Large and Compact | In Classic it touches the date when there are more than four buttons |
| Small colour changes for contrast, and up to 2 px in the focus | Text stays readable, within the limits in `tools/parity.py` |
