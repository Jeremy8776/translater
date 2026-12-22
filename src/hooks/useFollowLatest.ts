import { useEffect, useRef } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { FollowLatest } from '../services/followLatest';

/** Keeps a scrolling transcript at its newest line unless the reader has scrolled back (services/followLatest.ts). */
export function useFollowLatest(toEnd: () => void, tolerance: number) {
    const latest = useRef(toEnd);
    latest.current = toEnd;
    const ref = useRef<FollowLatest | null>(null);
    if (!ref.current) ref.current = new FollowLatest(() => latest.current(), tolerance);
    const follow = ref.current;
    useEffect(() => () => follow.dispose(), [follow]);
    return {
        follow,
        /** Spread onto the ScrollView or FlatList. */
        scrollProps: {
            scrollEventThrottle: 32,
            onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => follow.scrolled(event.nativeEvent),
            onTouchStart: () => follow.touched(),
        },
    };
}
