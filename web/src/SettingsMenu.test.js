import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettingsMenu from './SettingsMenu';

const openSettings = (useLocationHistory = false, lowPerformance = true) => {
    const onChange = jest.fn();
    render(<SettingsMenu settings={{ useLocationHistory, lowPerformance }} onChange={onChange} />);
    userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    return onChange;
};

test('the panel stays closed until the icon is pressed', () => {
    render(<SettingsMenu settings={{ useLocationHistory: false, lowPerformance: true }} onChange={() => {}} />);

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('switch', { name: 'Use location history' })).not.toBeChecked();
});

test('the toggle reports the chosen source', () => {
    const onChange = openSettings();

    userEvent.click(screen.getByRole('switch', { name: 'Use location history' }));

    expect(onChange).toHaveBeenCalledWith({ useLocationHistory: true });
});

test('the low performance toggle turns the point limit off', () => {
    const onChange = openSettings();

    const toggle = screen.getByRole('switch', { name: 'Low performance mode' });
    expect(toggle).toBeChecked();
    expect(screen.getByText('Showing a limited number of points')).toBeInTheDocument();
    userEvent.click(toggle);

    expect(onChange).toHaveBeenCalledWith({ lowPerformance: false });
});

test('says when all points are shown', () => {
    openSettings(false, false);

    expect(screen.getByText('Showing all points')).toBeInTheDocument();
});

test('shows which source is in use', () => {
    openSettings(true);

    expect(screen.getByText('Showing location history')).toBeInTheDocument();
});

test('Escape and pressing outside close the panel', () => {
    openSettings();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getAllByRole('switch').length).toBeGreaterThan(0);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
});
