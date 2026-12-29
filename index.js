'use strict';
// friendlist-fix by Regini, changed by DTmaik.
// The client freezes when friend updates come in while its list is full. So the client's list stays empty while the window is
// closed, and is filled when the window is opened (C_UPDATE_FRIEND_INFO).
// S_FRIEND_LIST has no online status, that comes with S_UPDATE_FRIEND_INFO and only counts for friends already in the list. So the
// server's packet is held back, and the mod sends the list first and then the status. The server does not always send every
// friend, so the last known status of everyone is kept and sent along.
const path = require('path');

const ONLINE = 0;
const REPLY_WAIT = 1500; // ms: no answer from the server after opening the window -> show what is known

module.exports = function friendlistFix(d) {
	d.dispatch.addDefinition('S_FRIEND_LIST', 99, path.join(__dirname, './S_FRIEND_LIST.99.def'), true);
	d.dispatch.addDefinition('S_UPDATE_FRIEND_INFO', 99, path.join(__dirname, './S_UPDATE_FRIEND_INFO.99.def'), true);

	let friendlist;        // the last list from the server
	let known = new Map(); // playerId -> last S_UPDATE_FRIEND_INFO entry
	let opening = false;   // the window was opened, waiting for the server's answer
	let shown = false;     // the window was opened since the last loading screen: the client has the list
	let timer = null;

	const incomingRequest = () => !!friendlist && friendlist.friends.some(f => f.type === 2);

	// an open friend request has to stay visible in the client: do not empty the list then
	function empty() {
		if (!incomingRequest()) d.send('S_FRIEND_LIST', 99, { personalNote: '', friends: [] });
	}

	function show() {
		opening = false;
		shown = true;
		d.clearTimeout(timer);
		if (!friendlist) return;
		const friends = friendlist.friends.map(f => {
			const k = known.get(f.playerId);
			return k ? Object.assign({}, f, { level: k.level, worldId: k.worldId, guardId: k.guardId, sectionId: k.sectionId, lastOnline: k.lastOnline }) : f;
		});
		d.send('S_FRIEND_LIST', 99, { personalNote: friendlist.personalNote, friends });
		const status = friends.map(f => known.get(f.playerId)).filter(Boolean);
		if (status.length) d.send('S_UPDATE_FRIEND_INFO', 99, { friends: status });
	}

	const reset = () => { friendlist = undefined; known.clear(); opening = shown = false; d.clearTimeout(timer); };
	d.hook('S_SELECT_USER', '*', reset);
	d.hook('S_LOAD_TOPO', '*', () => { shown = false; empty(); });

	d.hook('S_FRIEND_LIST', 99, event => {
		friendlist = event;
		if (incomingRequest()) return; // the client needs it for the request
		if (shown) show(); // the window may be open (friend added or accepted)
		else empty();
		return false;
	});

	d.hook('C_UPDATE_FRIEND_INFO', '*', () => {
		opening = true;
		empty();
		d.clearTimeout(timer);
		timer = d.setTimeout(show, REPLY_WAIT);
	});

	d.hook('S_UPDATE_FRIEND_INFO', 99, event => {
		for (const f of event.friends) {
			const before = known.get(f.playerId);
			known.set(f.playerId, Object.assign({}, f));
			if (!opening && event.friends.length === 1 && f.status === ONLINE && !(before && before.status === ONLINE))
				d.send('S_DUNGEON_EVENT_MESSAGE', '*', { type: 1, chat: 0, channel: 27, message: `${f.name} has come online.` });
		}
		if (opening) show();
		return false;
	});

	d.hook('S_CHANGE_FRIEND_STATE', '*', event => {
		const k = known.get(event.playerId);
		if (k) k.status = event.state;
	});

	d.hook('S_RESULT_CHANGE_MY_PROFILE', '*', event => {
		if (friendlist) friendlist.personalNote = event.text;
	});

	d.hook('S_DELETE_FRIEND', '*', event => {
		known.delete(event.id);
		if (friendlist) friendlist.friends = friendlist.friends.filter(f => f.playerId !== event.id);
	});

	d.hook('C_EDIT_FRIEND_GROUP', '*', event => {
		if (!friendlist) return;
		for (const m of event.friends)
			for (const f of friendlist.friends) if (f.playerId === m.playerId) f.group = m.id;
	});

	d.hook('C_ADD_FRIEND_GROUP', '*', event => {
		if (!friendlist) return;
		for (const f of friendlist.friends) if (event.friends.includes(f.playerId)) f.group = event.id;
	});

	// "tera reload friendlist-fix" keeps the list
	this.saveState = () => ({ friendlist, known: [...known] });
	this.loadState = state => {
		if (!state) return;
		friendlist = state.friendlist;
		known = new Map(state.known);
	};
	this.destructor = () => d.clearTimeout(timer);
};
