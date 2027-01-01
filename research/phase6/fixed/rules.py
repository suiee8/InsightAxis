"""Frozen daily rule definitions. Supply Stage B Structure to the constructor."""
from collections import deque
from math import log

RULES = ['Momentum','Break','Wave3','Unwind']


class Daily:
    def __init__(self, structure):
        self.engine = structure(1440)
        self.clear()

    def clear(self):
        self.closes = deque(maxlen=21)
        self.points = deque(maxlen=3)
        self.levels = {}
        self.wave = None

    def confirm(self, p):
        self.points.append(p)
        self.levels[p.side] = p.price
        self.wave = None
        if len(self.points) == 3:
            a,b,c = self.points
            side = b.side
            leg = side*(b.price-a.price)
            if leg > 0 and side*(c.price-a.price)>0 and .38 <= side*(b.price-c.price)/leg <= .79:
                self.wave = (side,b.price)

    def push(self, t, o, high, low, close, valid):
        segment = self.engine.segment
        snap = self.engine.push(t,o,high,low,close,valid)
        if snap.segment != segment:
            self.clear()
        if self.engine.prev is None:
            return (0,0,0)
        self.closes.append(close)
        if snap.event is not None:
            assert snap.event.confirmed == t
            self.confirm(snap.event)
        r = log(close/self.closes[0]) if len(self.closes)==21 else 0
        hits = [side for side,price in self.levels.items() if side*(close-price)>0]
        for side in hits:
            del self.levels[side]
        wave = 0
        if self.wave and self.wave[0]*(close-self.wave[1])>0:
            wave = self.wave[0]
            self.wave = None
        return (int(r>0)-int(r<0),sum(hits),wave)


def unwind(r, sd, x6, x7, x8, x13, x15):
    return ((x8==1)&(sd>0)&(r< -2*sd)&(x6<-.6)&(x7>log(1.5))&(x15==1)&(x13<0)).astype('int8')
