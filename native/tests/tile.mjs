// Known difference: Classic shows its Live TV as the IPTV card, unless an IPTV app already has that name. In the native Home it is an app of its own,
// always with its own picture and name. To run in the page's context after calm.js: everything else about the looks is compared as it is.
export const OWN_TILE = "autoLook = (classic => a => (a.id === '__live' ? {} : classic(a)))(autoLook);";
